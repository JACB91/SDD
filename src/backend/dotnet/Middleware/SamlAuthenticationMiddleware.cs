// ---------------------------------------------------------------
// SAML 2.0 Authentication Middleware (OWIN/Katana)
// .NET Framework 4.7-4.8 | Kentor.AuthServices (SustainSys.Saml2)
//
// Features:
//  - Redirects unauthenticated requests to Azure AD B2C SAML IdP
//  - Handles ACS (Assertion Consumer Service) endpoint
//  - Processes SAML response, extracts claims
//  - Sets Thread.CurrentPrincipal & HttpContext.User
//  - Handles Single Logout (SLO)
// ---------------------------------------------------------------

using System;
using System.Configuration;
using System.Linq;
using System.Security.Claims;
using System.Security.Cryptography.X509Certificates;
using System.Threading.Tasks;
using System.Web;
using Kentor.AuthServices;
using Kentor.AuthServices.Configuration;
using Kentor.AuthServices.WebSso;
using Microsoft.Owin;
using Microsoft.Owin.Security;

namespace SDD.Backend.Middleware
{
    /// <summary>
    /// OWIN middleware that integrates SustainSys.Saml2 for SAML-based
    /// authentication against Azure AD B2C.
    /// </summary>
    public class SamlAuthenticationMiddleware : OwinMiddleware
    {
        private readonly Saml2AuthenticationOptions _options;

        /// <summary>
        /// Initializes the middleware with SAML configuration options.
        /// </summary>
        public SamlAuthenticationMiddleware(
            OwinMiddleware next,
            Saml2AuthenticationOptions options)
            : base(next)
        {
            _options = options ?? throw new ArgumentNullException(nameof(options));
        }

        /// <summary>
        /// Main invocation point for every HTTP request.
        /// </summary>
        public override async Task Invoke(IOwinContext context)
        {
            if (context == null)
                throw new ArgumentNullException(nameof(context));

            var request = context.Request;

            // --- 1. Handle ACS (Assertion Consumer Service) callback ---
            if (IsAcsEndpoint(request))
            {
                await HandleAcsAsync(context);
                return;
            }

            // --- 2. Handle Single Logout (SLO) ---
            if (IsSloEndpoint(request))
            {
                await HandleSloAsync(context);
                return;
            }

            // --- 3. Login initiation ---
            if (IsLoginEndpoint(request))
            {
                await InitiateLoginAsync(context);
                return;
            }

            // --- 4. Metadata endpoint (optional, for B2C IdP discovery) ---
            if (IsMetadataEndpoint(request))
            {
                await ServeMetadataAsync(context);
                return;
            }

            // --- 5. For all other requests, check if the user is authenticated ---
            if (!context.Authentication.User?.Identity?.IsAuthenticated ?? true)
            {
                // Store the originally requested URL so we can return after login
                var returnUrl = request.Uri.ToString();
                var loginUrl = BuildLoginUrl(returnUrl);
                context.Response.Redirect(loginUrl);
                return;
            }

            // User is authenticated — continue the pipeline
            await Next.Invoke(context);
        }

        // ------------------------------------------------------------------
        // Private helpers
        // ------------------------------------------------------------------

        /// <summary>
        /// Processes the SAML response posted by B2C to the ACS endpoint.
        /// Extracts claims and establishes the authenticated session.
        /// </summary>
        private async Task HandleAcsAsync(IOwinContext context)
        {
            try
            {
                var request = context.Request;

                // Read the SAML response from the POST body
                var form = await request.ReadFormAsync();
                var samlResponse = form["SAMLResponse"];

                if (string.IsNullOrEmpty(samlResponse))
                {
                    context.Response.StatusCode = 400;
                    await context.Response.WriteAsync("Missing SAMLResponse parameter.");
                    return;
                }

                // Use Kentor.AuthServices to process the SAML response
                var kentorOptions = CreateKentorOptions();
                var commandResult = CommandFactory
                    .GetCommand(CommandFactory.AcsCommandName)
                    .Run(request.Environment, samlResponse);

                // If Kentor processed successfully, extract claims
                if (commandResult.Principal?.Identity is ClaimsIdentity identity
                    && identity.IsAuthenticated)
                {
                    // Transform SAML claims to application claims
                    var transformedPrincipal = TransformClaims(commandResult.Principal);

                    // Set the current principal for this request and thread
                    context.Request.User = transformedPrincipal;
                    Thread.CurrentPrincipal = transformedPrincipal;

                    // Issue an application cookie (or session) so subsequent requests
                    // are recognized as authenticated
                    context.Authentication.SignIn(
                        new AuthenticationProperties
                        {
                            IsPersistent = true,
                            ExpiresUtc = DateTimeOffset.UtcNow.AddHours(8),
                        },
                        transformedPrincipal.Identities.First()
                    );

                    // Redirect to the originally requested page (RelayState)
                    var relayState = form["RelayState"];
                    var redirectUrl = !string.IsNullOrEmpty(relayState)
                        ? relayState
                        : _options.DefaultReturnUrl ?? "/";

                    context.Response.Redirect(redirectUrl);
                }
                else
                {
                    context.Response.StatusCode = 401;
                    await context.Response.WriteAsync("SAML authentication failed.");
                }
            }
            catch (Exception ex)
            {
                // Log the error (in production, use your logging framework)
                System.Diagnostics.Trace.TraceError(
                    $"[SamlAuthenticationMiddleware] ACS processing error: {ex}");

                context.Response.StatusCode = 500;
                await context.Response.WriteAsync(
                    "An error occurred while processing the authentication response.");
            }
        }

        /// <summary>
        /// Handles the SAML Single Logout (SLO) request/response from B2C.
        /// </summary>
        private async Task HandleSloAsync(IOwinContext context)
        {
            try
            {
                var request = context.Request;

                // Determine if this is a logout request or response
                var form = await request.ReadFormAsync();
                var samlMessage = form["SAMLRequest"] ?? form["SAMLResponse"];

                var kentorOptions = CreateKentorOptions();

                // Kentor handles both logout requests and responses
                var commandResult = CommandFactory
                    .GetCommand(CommandFactory.LogoutCommandName)
                    .Run(request.Environment, samlMessage);

                // Clear the local session / cookie
                context.Authentication.SignOut();

                // Redirect to post-logout URL or home
                var redirectUrl = _options.PostLogoutRedirectUri ?? "/";
                context.Response.Redirect(redirectUrl);
            }
            catch (Exception ex)
            {
                System.Diagnostics.Trace.TraceError(
                    $"[SamlAuthenticationMiddleware] SLO processing error: {ex}");

                // Even if processing fails, sign the user out locally
                context.Authentication.SignOut();
                context.Response.Redirect("/");
            }
        }

        /// <summary>
        /// Initiates the SAML login flow by building the AuthnRequest and
        /// redirecting the user's browser to the B2C SAML identity provider.
        /// </summary>
        private async Task InitiateLoginAsync(IOwinContext context)
        {
            var returnUrl = context.Request.Query["ReturnUrl"] ?? "/";

            // Construct the AuthnRequest via Kentor
            var kentorOptions = CreateKentorOptions();
            var relayState = returnUrl;

            var commandResult = CommandFactory
                .GetCommand(CommandFactory.SignInCommandName)
                .Run(context.Environment, relayState);

            // Kentor will set the response to a 302 redirect to the IdP
            // The command result already writes to the OWIN response
            // (we rely on Kentor's built-in sign-in command)
        }

        /// <summary>
        /// Serves the SAML SP metadata XML for IdP configuration.
        /// </summary>
        private async Task ServeMetadataAsync(IOwinContext context)
        {
            var kentorOptions = CreateKentorOptions();
            var commandResult = CommandFactory
                .GetCommand(CommandFactory.MetadataCommandName)
                .Run(context.Environment, null);

            context.Response.ContentType = "application/samlmetadata+xml";
            await context.Response.WriteAsync(commandResult.Content);
        }

        /// <summary>
        /// Transforms SAML claims into application-specific claims, applying
        /// role mappings and claim formatting rules.
        /// </summary>
        private ClaimsPrincipal TransformClaims(ClaimsPrincipal samlPrincipal)
        {
            var identity = samlPrincipal.Identity as ClaimsIdentity;
            var claims = identity?.Claims.ToList() ?? new List<Claim>();

            // Delegate detailed claim transformation to the helper
            var transformer = new Helpers.ClaimsTransformation(_options);
            var transformedClaims = transformer.Transform(claims);

            var transformedIdentity = new ClaimsIdentity(
                transformedClaims,
                identity?.AuthenticationType ?? "SAML",
                ClaimTypes.Name,
                ClaimTypes.Role);

            return new ClaimsPrincipal(transformedIdentity);
        }

        /// <summary>
        /// Creates the SustainSys.Saml2 configuration from our strongly-typed options.
        /// </summary>
        private KentorAuthServicesSection CreateKentorOptions()
        {
            // In production this reads from web.config <kentor.authServices>
            // The section is auto-loaded by Kentor. We expose the manual
            // override path via _options for programmatic configuration.

            var section = ConfigurationManager.GetSection("kentor.authServices")
                as KentorAuthServicesSection;

            if (section == null)
            {
                // Fallback: build options from our _options object
                throw new InvalidOperationException(
                    "kentor.authServices section not found in web.config. " +
                    "Please configure the SAML2 SP in web.config or provide options programmatically.");
            }

            return section;
        }

        /// <summary>
        /// Builds a login URL that points to our /auth/login endpoint,
        /// preserving the ReturnUrl so we can redirect the user back.
        /// </summary>
        private string BuildLoginUrl(string returnUrl)
        {
            var encodedReturnUrl = HttpUtility.UrlEncode(returnUrl);
            return $"{_options.LoginPath ?? "/auth/login"}?ReturnUrl={encodedReturnUrl}";
        }

        // ---- Path helpers ----

        private bool IsAcsEndpoint(IOwinRequest request)
        {
            var path = request.Path.Value ?? string.Empty;
            return path.Equals(
                _options.AcsPath ?? "/auth/acs",
                StringComparison.OrdinalIgnoreCase);
        }

        private bool IsSloEndpoint(IOwinRequest request)
        {
            var path = request.Path.Value ?? string.Empty;
            return path.Equals(
                _options.SloPath ?? "/auth/slo",
                StringComparison.OrdinalIgnoreCase);
        }

        private bool IsLoginEndpoint(IOwinRequest request)
        {
            var path = request.Path.Value ?? string.Empty;
            return path.Equals(
                _options.LoginPath ?? "/auth/login",
                StringComparison.OrdinalIgnoreCase);
        }

        private bool IsMetadataEndpoint(IOwinRequest request)
        {
            var path = request.Path.Value ?? string.Empty;
            return path.Equals(
                _options.MetadataPath ?? "/auth/metadata",
                StringComparison.OrdinalIgnoreCase);
        }
    }

    // ------------------------------------------------------------------
    // Options class
    // ------------------------------------------------------------------

    /// <summary>
    /// Strongly-typed options for SAML 2.0 authentication.
    /// </summary>
    public class Saml2AuthenticationOptions
    {
        /// <summary>SP entity ID (e.g., "https://myapp.azurewebsites.net/auth/metadata")</summary>
        public string EntityId { get; set; } = string.Empty;

        /// <summary>Default URL to return to after successful login if RelayState is empty</summary>
        public string DefaultReturnUrl { get; set; } = "/";

        /// <summary>URL of the B2C SAML metadata (e.g., "https://tenant.b2clogin.com/.../samlp/metadata")</summary>
        public string B2CMetadataUrl { get; set; } = string.Empty;

        /// <summary>Path to the SAML signing certificate (.pfx) for the SP</summary>
        public string SigningCertificatePath { get; set; } = string.Empty;

        /// <summary>Password for the signing certificate, if any</summary>
        public string SigningCertificatePassword { get; set; } = string.Empty;

        /// <summary>ACS endpoint path (relative, e.g., "/auth/acs")</summary>
        public string AcsPath { get; set; } = "/auth/acs";

        /// <summary>Single Logout endpoint path</summary>
        public string SloPath { get; set; } = "/auth/slo";

        /// <summary>Login initiation path</summary>
        public string LoginPath { get; set; } = "/auth/login";

        /// <summary>Metadata endpoint path</summary>
        public string MetadataPath { get; set; } = "/auth/metadata";

        /// <summary>Post-logout redirect URI</summary>
        public string PostLogoutRedirectUri { get; set; } = "/";

        /// <summary>B2C policy name for SAML (e.g., "B2C_1A_SAML_signup_signin")</summary>
        public string B2CPolicyName { get; set; } = string.Empty;
    }
}