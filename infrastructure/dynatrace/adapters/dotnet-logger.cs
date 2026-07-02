// ---------------------------------------------------------------
// Dynatrace OpenTelemetry Adapter for .NET Framework 4.7-4.8
// ---------------------------------------------------------------
//
// Features:
//  - HttpClient wrapper that injects Dynatrace trace context headers
//  - Custom ILogger implementation that creates Dynatrace spans
//  - Configuration from appSettings (set by Terraform)
//  - Correlation ID propagation across service boundaries
//
// Dependencies (NuGet):
//  - System.Net.Http (HttpClient)
//  - OpenTelemetry (v1.x with .NET Framework compatibility)
//  - Dynatrace.OneAgent.Sdk (for OneAgent integration where available)
// ---------------------------------------------------------------

using System;
using System.Configuration;
using System.Diagnostics;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Threading;
using System.Threading.Tasks;

// Note: In .NET Framework 4.7-4.8, some of the modern OpenTelemetry
// APIs require compatibility shims. This adapter uses the patterns
// that work with the Dynatrace OneAgent SDK for .NET Framework.

namespace SDD.Infrastructure.Dynatrace.Adapters
{
    // ---------------------------------------------------------------
    // Configuration
    // ---------------------------------------------------------------

    /// <summary>
    /// Dynatrace configuration, read from appSettings or Terraform.
    /// </summary>
    public static class DynatraceConfig
    {
        /// <summary>Dynatrace tenant URL (e.g., https://abc123.live.dynatrace.com)</summary>
        public static string TenantUrl =>
            ConfigurationManager.AppSettings["Dynatrace:TenantUrl"] ?? string.Empty;

        /// <summary>Dynatrace API token (exposed via Key Vault reference in App Service)</summary>
        public static string ApiToken =>
            ConfigurationManager.AppSettings["Dynatrace:ApiToken"] ?? string.Empty;

        /// <summary>Logical application name for this service</summary>
        public static string ApplicationId =>
            ConfigurationManager.AppSettings["Dynatrace:ApplicationId"] ?? "SDD-DotNet";

        /// <summary>Enable / disable correlation ID propagation</summary>
        public static bool CorrelationEnabled
        {
            get
            {
                var val = ConfigurationManager.AppSettings["Dynatrace:CorrelationEnabled"];
                return val == null || bool.Parse(val);
            }
        }
    }

    // ---------------------------------------------------------------
    // HTTP Client Wrapper with Trace Context Injection
    // ---------------------------------------------------------------

    /// <summary>
    /// Wraps HttpClient to automatically inject Dynatrace trace context
    /// headers into outbound HTTP requests.
    ///
    /// Dynatrace OneAgent on .NET Framework auto-instruments the standard
    /// HttpClient. This wrapper provides additional manual trace context
    /// propagation headers that complement the automatic instrumentation.
    /// </summary>
    public class DynatraceTraceHttpClient : IDisposable
    {
        private readonly HttpClient _innerClient;
        private readonly string _serviceName;
        private static readonly AsyncLocal<string> _correlationId = new AsyncLocal<string>();

        // Dynatrace trace context header names (W3C Trace Context standard)
        private const string TraceParentHeader = "traceparent";
        private const string TraceStateHeader = "tracestate";
        private const string CorrelationIdHeader = "X-Correlation-ID";
        private const string RequestIdHeader = "X-Request-ID";

        /// <summary>
        /// Gets or sets the current correlation ID for this async context.
        /// </summary>
        public static string? CurrentCorrelationId
        {
            get => _correlationId.Value;
            set => _correlationId.Value = value;
        }

        public DynatraceTraceHttpClient(string serviceName)
            : this(serviceName, CreateDefaultHandler())
        {
        }

        public DynatraceTraceHttpClient(string serviceName, HttpMessageHandler handler)
        {
            _serviceName = serviceName ?? throw new ArgumentNullException(nameof(serviceName));
            _innerClient = new HttpClient(handler, disposeHandler: true);

            // Set default headers
            _innerClient.DefaultRequestHeaders.Accept.Add(
                new MediaTypeWithQualityHeaderValue("application/json"));
            _innerClient.DefaultRequestHeaders.Add(
                "User-Agent", $"SDD-DotNet/{_serviceName} DynatraceAdapter/1.0");
        }

        /// <summary>
        /// Sends an HTTP request with Dynatrace trace context headers automatically injected.
        /// </summary>
        public async Task<HttpResponseMessage> SendAsync(
            HttpRequestMessage request,
            CancellationToken cancellationToken = default)
        {
            InjectTraceContext(request);
            return await _innerClient.SendAsync(request, cancellationToken);
        }

        /// <summary>
        /// Convenience GET method.
        /// </summary>
        public Task<HttpResponseMessage> GetAsync(
            string url,
            CancellationToken cancellationToken = default)
        {
            var request = new HttpRequestMessage(HttpMethod.Get, url);
            return SendAsync(request, cancellationToken);
        }

        /// <summary>
        /// Convenience POST method with JSON content.
        /// </summary>
        public Task<HttpResponseMessage> PostAsJsonAsync<T>(
            string url,
            T payload,
            CancellationToken cancellationToken = default)
        {
            var request = new HttpRequestMessage(HttpMethod.Post, url);
            request.Content = new StringContent(
                Newtonsoft.Json.JsonConvert.SerializeObject(payload),
                System.Text.Encoding.UTF8,
                "application/json");
            return SendAsync(request, cancellationToken);
        }

        /// <summary>
        /// Injects Dynatrace trace context headers and correlation IDs
        /// into the outgoing HTTP request.
        /// </summary>
        private void InjectTraceContext(HttpRequestMessage request)
        {
            if (request == null) throw new ArgumentNullException(nameof(request));

            // --- W3C Trace Context ---
            // If OneAgent is running, it will have already populated the
            // current Activity. We propagate the traceparent and tracestate.
            var currentActivity = Activity.Current;
            if (currentActivity != null && currentActivity.IdFormat == ActivityIdFormat.W3C)
            {
                // Remove existing headers to avoid duplication
                request.Headers.Remove(TraceParentHeader);
                request.Headers.Remove(TraceStateHeader);

                // traceparent: version-traceid-spanid-flags
                // Dynatrace OneAgent sets this via the current Activity
                var traceParent = $"00-{currentActivity.TraceId}-{currentActivity.SpanId}-01";
                request.Headers.Add(TraceParentHeader, traceParent);

                if (!string.IsNullOrEmpty(currentActivity.TraceStateString))
                {
                    request.Headers.Add(TraceStateHeader, currentActivity.TraceStateString);
                }
            }

            // --- Correlation ID ---
            if (DynatraceConfig.CorrelationEnabled)
            {
                var correlationId = CurrentCorrelationId ?? GenerateCorrelationId();

                if (!request.Headers.Contains(CorrelationIdHeader))
                {
                    request.Headers.Add(CorrelationIdHeader, correlationId);
                }

                if (!request.Headers.Contains(RequestIdHeader))
                {
                    request.Headers.Add(RequestIdHeader, correlationId);
                }

                // Store the correlation ID back for this async context
                CurrentCorrelationId = correlationId;
            }
        }

        private static string GenerateCorrelationId()
        {
            return Guid.NewGuid().ToString("N"); // 32 hex chars
        }

        private static HttpMessageHandler CreateDefaultHandler()
        {
            var handler = new HttpClientHandler
            {
                AllowAutoRedirect = true,
                MaxAutomaticRedirections = 5,
                UseCookies = false,
                AutomaticDecompression =
                    System.Net.DecompressionMethods.GZip |
                    System.Net.DecompressionMethods.Deflate,
            };

            // Configure TLS 1.2+ for Azure communication
            if (handler.SupportsProtocol(nameof(System.Net.SecurityProtocolType.Tls12)))
            {
                System.Net.ServicePointManager.SecurityProtocol |=
                    System.Net.SecurityProtocolType.Tls12;
            }

            return handler;
        }

        public void Dispose()
        {
            _innerClient?.Dispose();
        }
    }

    // ---------------------------------------------------------------
    // Dynatrace-aware ILogger Implementation
    // ---------------------------------------------------------------

    /// <summary>
    /// Custom ILogger implementation that creates Dynatrace custom
    /// spans for significant application events.
    ///
    /// This works alongside the OneAgent SDK for .NET Framework.
    /// When OneAgent is installed on the host, the Activity API
    /// automatically creates PurePath nodes that are visible in
    /// the Dynatrace distributed traces view.
    /// </summary>
    public class DynatraceLogger : IDisposable
    {
        private readonly string _serviceName;
        private static readonly ActivitySource _activitySource;

        static DynatraceLogger()
        {
            _activitySource = new ActivitySource(
                DynatraceConfig.ApplicationId,
                "1.0.0");
        }

        public DynatraceLogger(string serviceName)
        {
            _serviceName = serviceName ?? throw new ArgumentNullException(nameof(serviceName));
        }

        /// <summary>
        /// Logs an informational message and creates a Dynatrace custom span.
        /// </summary>
        public void LogInfo(string message, string? operationName = null)
        {
            Trace.TraceInformation(
                $"[{_serviceName}] {message}");
            RecordCustomEvent("INFO", message, operationName);
        }

        /// <summary>
        /// Logs a warning and creates a Dynatrace custom span.
        /// </summary>
        public void LogWarning(string message, string? operationName = null)
        {
            Trace.TraceWarning(
                $"[{_serviceName}] WARNING: {message}");
            RecordCustomEvent("WARN", message, operationName);
        }

        /// <summary>
        /// Logs an error with full exception details and reports to Dynatrace.
        /// </summary>
        public void LogError(Exception ex, string? operationName = null)
        {
            var message = $"[{_serviceName}] ERROR: {ex}";
            Trace.TraceError(message);
            RecordCustomEvent("ERROR", ex.Message, operationName ?? "UnhandledError");

            // For critical errors, also tag the current request as failed
            AddCustomRequestAttribute("error.message", ex.Message);
            AddCustomRequestAttribute("error.type", ex.GetType().Name);
        }

        /// <summary>
        /// Starts a new traced operation (creates an Activity, which
        /// Dynatrace renders as a span / PurePath node).
        /// </summary>
        public IDisposable? StartOperation(string operationName)
        {
            if (_activitySource.HasListeners())
            {
                var activity = _activitySource.StartActivity(operationName);
                if (activity != null)
                {
                    activity.SetTag("service.name", _serviceName);
                    activity.SetTag("dynatrace.application", DynatraceConfig.ApplicationId);

                    return new ActivityScope(activity);
                }
            }

            // If no listeners, return a no-op scope
            return null;
        }

        /// <summary>
        /// Adds a custom tag/attribute to the current distributed trace.
        /// These appear as request attributes in Dynatrace.
        /// </summary>
        public void AddCustomRequestAttribute(string key, string value)
        {
            var currentActivity = Activity.Current;
            if (currentActivity != null)
            {
                currentActivity.SetTag(key, value);
            }
        }

        /// <summary>
        /// Records a custom event as a span in the trace.
        /// </summary>
        private void RecordCustomEvent(
            string level,
            string message,
            string? operationName)
        {
            var activityName = operationName ?? $"{_serviceName}.Log.{level}";

            using (var scope = StartOperation(activityName))
            {
                var currentActivity = Activity.Current;
                if (currentActivity != null)
                {
                    currentActivity.SetTag("log.level", level);
                    currentActivity.SetTag("log.message", message);
                    currentActivity.SetTag("service.name", _serviceName);
                }
            }
        }

        public void Dispose()
        {
            // Nothing to dispose — ActivitySource is static
        }

        // -----------------------------------------------------------
        // Activity scope helper
        // -----------------------------------------------------------

        private sealed class ActivityScope : IDisposable
        {
            private readonly Activity _activity;

            public ActivityScope(Activity activity)
            {
                _activity = activity;
                _activity.Start();
            }

            public void Dispose()
            {
                _activity?.Dispose();
            }
        }
    }

    // ---------------------------------------------------------------
    // Helper: supports protocol check
    // ---------------------------------------------------------------

    internal static class HttpHandlerExtensions
    {
        public static bool SupportsProtocol(
            this HttpClientHandler handler,
            string protocolName)
        {
            // .NET Framework 4.7+ supports TLS 1.2 by default
            // This is a safe check for protocol availability
            try
            {
                System.Net.ServicePointManager.SecurityProtocol |=
                    System.Net.SecurityProtocolType.Tls12;
                return true;
            }
            catch
            {
                return false;
            }
        }
    }
}