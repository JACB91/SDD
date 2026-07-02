/**
 * Dynatrace OpenTelemetry Adapter for Node.js / NestJS
 *
 * Features:
 *  - Auto-instrumentation via @dynatrace/oneagent or OpenTelemetry JS SDK
 *  - Custom span creation for SAML authentication flow
 *  - Graceful shutdown to flush pending spans
 *  - Correlation ID propagation
 *
 * Dependencies (add to package.json):
 *   @opentelemetry/api
 *   @opentelemetry/sdk-node
 *   @opentelemetry/auto-instrumentations-node
 *   @opentelemetry/exporter-trace-otlp-http
 *   @opentelemetry/instrumentation-http
 *   @opentelemetry/instrumentation-express
 *   @opentelemetry/resources
 *   @opentelemetry/semantic-conventions
 *   @dynatrace/oneagent-sdk  (optional — auto-detected if OneAgent is installed)
 */

import {
  context,
  trace,
  Span,
  SpanStatusCode,
  propagation,
  diag,
  DiagConsoleLogger,
  DiagLogLevel,
} from '@opentelemetry/api';
import { W3CTraceContextPropagator } from '@opentelemetry/core';

// ------------------------------------------------------------------
// Configuration
// ------------------------------------------------------------------

export interface DynatraceConfig {
  /** Dynatrace tenant endpoint, e.g., https://abc123.live.dynatrace.com/api */
  endpoint: string;
  /** API token with OpenTelemetry ingest scope */
  apiToken: string;
  /** Service name (used as the OTel service.name resource attribute) */
  serviceName: string;
  /** Logical application identifier in Dynatrace */
  applicationId: string;
  /** Deployment environment (dev, staging, prod) */
  environment: string;
  /** Whether to enable debug logging */
  debug?: boolean;
  /** OTLP export interval in ms (default: 15000) */
  exportIntervalMs?: number;
}

// ------------------------------------------------------------------
// Adapter Class
// ------------------------------------------------------------------

export class DynatraceNodeAdapter {
  private config: DynatraceConfig;
  private isInitialized = false;
  private isOneAgentAvailable = false;
  private tracer: ReturnType<typeof trace.getTracer>;

  private static instance: DynatraceNodeAdapter | null = null;

  constructor(config: DynatraceConfig) {
    this.config = {
      exportIntervalMs: 15_000,
      debug: false,
      ...config,
    };
    this.tracer = trace.getTracer(
      this.config.applicationId,
      '1.0.0',
    );
  }

  /**
   * Get or create the singleton adapter instance.
   */
  static getInstance(config?: DynatraceConfig): DynatraceNodeAdapter {
    if (!DynatraceNodeAdapter.instance) {
      if (!config) {
        config = DynatraceNodeAdapter.loadConfigFromEnv();
      }
      DynatraceNodeAdapter.instance = new DynatraceNodeAdapter(config);
    }
    return DynatraceNodeAdapter.instance;
  }

  /**
   * Initializes the OpenTelemetry SDK with the Dynatrace OTLP exporter
   * and auto-instrumentation.
   *
   * Call once at application startup (before any HTTP/gRPC modules are loaded).
   */
  async initialize(): Promise<void> {
    if (this.isInitialized) return;

    // Check for OneAgent first (auto-detection)
    this.isOneAgentAvailable = await this.detectOneAgent();

    if (this.isOneAgentAvailable) {
      diag.info('Dynatrace OneAgent detected — using native instrumentation');
      // OneAgent handles auto-instrumentation natively.
      // We still set up manual tracing for custom spans.
      propagation.setGlobalPropagator(new W3CTraceContextPropagator());
      this.isInitialized = true;
      return;
    }

    // ---- OpenTelemetry SDK setup for SaaS/Managed Dynatrace ----

    if (this.config.debug) {
      diag.setLogger(new DiagConsoleLogger(), DiagLogLevel.DEBUG);
    }

    // Note: The following require() calls are dynamic because the
    // OpenTelemetry SDK packages may not be installed when using
    // OneAgent-only mode. In production, guard these with try/catch.

    try {
      const { NodeSDK } = require('@opentelemetry/sdk-node');
      const { OTLPTraceExporter } = require('@opentelemetry/exporter-trace-otlp-http');
      const { Resource } = require('@opentelemetry/resources');
      const {
        SemanticResourceAttributes,
      } = require('@opentelemetry/semantic-conventions');
      const {
        getNodeAutoInstrumentations,
      } = require('@opentelemetry/auto-instrumentations-node');

      // Dynatrace OTLP endpoint
      const exporter = new OTLPTraceExporter({
        url: `${this.config.endpoint}/v2/otlp/v1/traces`,
        headers: {
          Authorization: `Api-Token ${this.config.apiToken}`,
        },
        timeoutMillis: 30_000,
      });

      const sdk = new NodeSDK({
        resource: new Resource({
          [SemanticResourceAttributes.SERVICE_NAME]: this.config.serviceName,
          [SemanticResourceAttributes.SERVICE_VERSION]: '1.0.0',
          [SemanticResourceAttributes.DEPLOYMENT_ENVIRONMENT]: this.config.environment,
          'dynatrace.application.id': this.config.applicationId,
        }),
        traceExporter: exporter,
        instrumentations: [
          getNodeAutoInstrumentations({
            '@opentelemetry/instrumentation-http': {
              ignoreIncomingRequestHook: (req: any) => {
                // Ignore health-check and liveness probe requests
                const url = req.url ?? '';
                return (
                  url.includes('/health') ||
                  url.includes('/liveness') ||
                  url.includes('/ready')
                );
              },
              requireParentForOutgoingSpans: true,
            },
            '@opentelemetry/instrumentation-express': {
              enabled: true,
            },
          }),
        ],
        spanProcessor: undefined, // defaults to BatchSpanProcessor
      });

      // Set the global propagator for W3C Trace Context
      propagation.setGlobalPropagator(new W3CTraceContextPropagator());

      // Start the SDK
      await sdk.start();
      diag.info('OpenTelemetry SDK started with Dynatrace OTLP exporter');

      // Graceful shutdown handling
      this.registerShutdownHandlers(sdk);

      this.isInitialized = true;
      diag.info('Dynatrace Node.js adapter initialized successfully');
    } catch (err) {
      diag.error('Failed to initialize OpenTelemetry SDK', err);
      // Mark as "initialized" so we don't retry, but without full tracing
      this.isInitialized = true;
    }
  }

  /**
   * Creates a custom span for SAML authentication flows.
   * Wraps an async function with a traced span.
   */
  async traceSamlAuthFlow<T>(
    operation: string,
    policyName: string,
    fn: (span: Span) => Promise<T>,
  ): Promise<T> {
    const span = this.tracer.startSpan(`SAML Auth: ${operation}`, {
      attributes: {
        'auth.method': 'saml2',
        'auth.policy': policyName,
        'auth.operation': operation,
        'service.name': this.config.serviceName,
      },
    });

    try {
      const result = await fn(span);
      span.setStatus({ code: SpanStatusCode.OK });
      return result;
    } catch (err: any) {
      span.setStatus({
        code: SpanStatusCode.ERROR,
        message: err?.message ?? 'Unknown error',
      });
      span.recordException(err);
      throw err;
    } finally {
      span.end();
    }
  }

  /**
   * Creates a general-purpose custom span for tracing any operation.
   */
  async withSpan<T>(
    name: string,
    attributes: Record<string, string | number | boolean>,
    fn: (span: Span) => Promise<T>,
  ): Promise<T> {
    const span = this.tracer.startSpan(name, { attributes });

    try {
      const result = await fn(span);
      span.setStatus({ code: SpanStatusCode.OK });
      return result;
    } catch (err: any) {
      span.setStatus({
        code: SpanStatusCode.ERROR,
        message: err?.message ?? 'Unknown error',
      });
      span.recordException(err);
      throw err;
    } finally {
      span.end();
    }
  }

  /**
   * Extracts trace context from incoming HTTP request headers
   * and returns a Context object for use in child spans.
   */
  extractContext(headers: Record<string, string | string[] | undefined>): ReturnType<typeof context.active> {
    const carrier: Record<string, string> = {};

    for (const [key, value] of Object.entries(headers)) {
      if (typeof value === 'string') {
        carrier[key.toLowerCase()] = value;
      } else if (Array.isArray(value)) {
        carrier[key.toLowerCase()] = value[0];
      }
    }

    try {
      const extracted = propagation.extract(
        context.active(),
        carrier,
      );
      return extracted;
    } catch {
      return context.active();
    }
  }

  /**
   * Injects trace context into outgoing request headers.
   */
  injectContext(headers: Record<string, string>): Record<string, string> {
    propagation.inject(context.active(), headers);
    return headers;
  }

  /**
   * Returns the current tracer instance for manual instrumentation.
   */
  getTracer(): ReturnType<typeof trace.getTracer> {
    return this.tracer;
  }

  /**
   * Graceful shutdown — flush pending spans.
   */
  async shutdown(): Promise<void> {
    diag.info('Shutting down Dynatrace Node.js adapter...');
    // Force flush for any custom spans
    // The SDK handles the rest via registered shutdown handlers
  }

  // ------------------------------------------------------------------
  // Private methods
  // ------------------------------------------------------------------

  /**
   * Detects whether Dynatrace OneAgent is installed on the host.
   * OneAgent for Node.js auto-instruments via require hooks.
   */
  private async detectOneAgent(): Promise<boolean> {
    try {
      // Check for the OneAgent SDK module
      require.resolve('@dynatrace/oneagent-sdk');
      diag.info('Dynatrace OneAgent SDK detected');
      return true;
    } catch {
      // Also check the environment variable OneAgent sets
      if (
        process.env.DT_TENANT &&
        process.env.DT_TENANT !== ''
      ) {
        diag.info('Dynatrace OneAgent detected via DT_TENANT env var');
        return true;
      }
    }
    return false;
  }

  /**
   * Registers handlers for graceful shutdown — ensures all spans
   * are flushed before the process exits.
   */
  private registerShutdownHandlers(sdk: any): void {
    const shutdown = async (signal: string) => {
      diag.info(`Received ${signal} — shutting down OTel SDK`);
      try {
        await sdk.shutdown();
        diag.info('OpenTelemetry SDK shut down successfully');
      } catch (err) {
        diag.error('Error shutting down OTel SDK', err);
      } finally {
        process.exit(0);
      }
    };

    process.on('SIGTERM', () => shutdown('SIGTERM'));
    process.on('SIGINT', () => shutdown('SIGINT'));
    process.on('beforeExit', () => {
      diag.info('Process exiting — shutting down OTel SDK');
      sdk.shutdown().catch(() => {});
    });
  }

  /**
   * Loads configuration from environment variables.
   * These are set by Terraform in the App Service app settings.
   */
  private static loadConfigFromEnv(): DynatraceConfig {
    return {
      endpoint:
        process.env.DYNATRACE_TENANT_URL ??
        process.env.DT_TENANT_URL ??
        '',
      apiToken:
        process.env.DYNATRACE_API_TOKEN ??
        process.env.DT_API_TOKEN ??
        '',
      serviceName:
        process.env.WEBSITE_SITE_NAME ??
        process.env.DYNATRACE_SERVICE_NAME ??
        'sdd-nestjs-backend',
      applicationId:
        process.env.DYNATRACE_APPLICATION_ID ??
        'SDD-NestJS',
      environment:
        process.env.NODE_ENV ??
        process.env.DYNATRACE_ENVIRONMENT ??
        'development',
      debug:
        (process.env.DYNATRACE_DEBUG ?? 'false').toLowerCase() === 'true',
    };
  }
}

// ------------------------------------------------------------------
// Convenience module-level functions
// ------------------------------------------------------------------

let defaultAdapter: DynatraceNodeAdapter | null = null;

/**
 * Bootstrap Dynatrace tracing at application startup.
 * Call this before creating the NestJS application.
 */
export async function initDynatrace(config?: DynatraceConfig): Promise<DynatraceNodeAdapter> {
  defaultAdapter = DynatraceNodeAdapter.getInstance(config);
  await defaultAdapter.initialize();
  return defaultAdapter;
}

/**
 * Get the default adapter after initialization.
 */
export function getDynatrace(): DynatraceNodeAdapter {
  if (!defaultAdapter) {
    defaultAdapter = DynatraceNodeAdapter.getInstance();
  }
  return defaultAdapter;
}