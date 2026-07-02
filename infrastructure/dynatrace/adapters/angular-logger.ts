/**
 * Dynatrace RUM Adapter for Angular
 * Provides custom user action tracking, session management, and XHR instrumentation.
 */
export interface DTRumConfig {
  applicationId: string;
  tenantUrl: string;
  reportUrl?: string;
  captureErrors?: boolean;
  userActionMaxDuration?: number;
}

declare global {
  interface Window {
    dtrum?: {
      identifyUser(userId: string): void;
      action(name: string, type: string, callback: () => void): void;
      signalLoadComplete(): void;
      signalOnLoadEnd(): void;
      enterAction(name: string, type: string, source?: string): number;
      leaveAction(actionId: number): void;
      reportError(error: Error | string, parentActionId?: number): void;
      addActionProperty(key: string, value: string): void;
      signalCustomEvent(name: string, properties?: Record<string, string>): void;
    };
  }
}

export class DTRumLogger {
  private config: DTRumConfig;
  private initialized: boolean = false;

  constructor(config: DTRumConfig) {
    this.config = {
      captureErrors: true,
      userActionMaxDuration: 60000,
      ...config,
    };
    this.initialize();
  }

  private initialize(): void {
    if (typeof window === 'undefined' || !this.config.applicationId) {
      console.warn('[Dynatrace] RUM not available — window or applicationId missing');
      return;
    }

    // Inject Dynatrace RUM script dynamically
    const script = document.createElement('script');
    script.type = 'text/javascript';
    script.crossOrigin = 'anonymous';
    script.src = `${this.config.tenantUrl}/jstag/managed/${this.config.applicationId}/ruxitagentjs`;
    script.onload = () => {
      this.initialized = true;
      window.dtrum?.signalLoadComplete();
    };
    script.onerror = () => {
      console.error('[Dynatrace] Failed to load RUM script');
    };
    document.head.appendChild(script);
  }

  /**
   * Track a user-initiated action (e.g., login, search, purchase).
   */
  trackAction(name: string, properties?: Record<string, string>): number | null {
    if (!this.initialized || !window.dtrum) return null;

    const actionId = window.dtrum.enterAction(name, 'click', 'user-interaction');

    if (properties) {
      for (const [key, value] of Object.entries(properties)) {
        if (key === 'userId') {
          window.dtrum.identifyUser(value);
        }
        window.dtrum.addActionProperty(key, value);
      }
    }

    // Auto-leave action after max duration
    setTimeout(() => {
      if (actionId) {
        window.dtrum?.leaveAction(actionId);
      }
    }, this.config.userActionMaxDuration);

    return actionId;
  }

  /**
   * End a previously started custom action.
   */
  endAction(actionId: number): void {
    window.dtrum?.leaveAction(actionId);
  }

  /**
   * Track an error event.
   */
  trackError(error: Error | string, parentActionId?: number): void {
    if (!this.config.captureErrors || !this.initialized) return;

    const errorObj = typeof error === 'string' ? new Error(error) : error;
    window.dtrum?.reportError(errorObj, parentActionId);
  }

  /**
   * Identify the current user for session tracking.
   * IMPORTANT: Use hashed user ID, never raw email or PII.
   */
  identifyUser(hashedUserId: string): void {
    if (!this.initialized) return;
    window.dtrum?.identifyUser(hashedUserId);
  }

  /**
   * Track a custom business event.
   */
  trackEvent(name: string, properties?: Record<string, string>): void {
    if (!this.initialized) return;
    window.dtrum?.signalCustomEvent(name, properties);
  }

  /**
   * Signal that the page has fully loaded (SPA navigation).
   */
  signalPageLoad(): void {
    window.dtrum?.signalLoadComplete();
  }

  /**
   * Create an HTTP interceptor function for Angular HttpClient.
   * Attaches Dynatrace trace context headers automatically.
   */
  createHttpInterceptor() {
    return (req: Request): Request => {
      if (this.initialized && window.dtrum) {
        // Dynatrace auto-instruments XHR/fetch; additional headers handled by OneAgent
      }
      return req;
    };
  }
}

/**
 * Global error handler for Angular that reports to Dynatrace.
 */
export function dynatraceErrorHandler(logger: DTRumLogger) {
  return (error: any): void => {
    logger.trackError(error);
    console.error('[Dynatrace] Unhandled error:', error);
  };
}
