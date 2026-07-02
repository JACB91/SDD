/**
 * @fileoverview iFrame Authentication Middleware
 *
 * Express/NestJS middleware for secure iframe-based authentication flows.
 * Handles proper security headers for framing, postMessage-based token
 * exchange, silent token refresh, and session cookie configuration
 * for cross-origin iframe scenarios.
 *
 * @module middleware/iframe-auth.middleware
 */

import { Request, Response, NextFunction } from 'express';
import { v4 as uuidv4 } from 'uuid';

// ---------------------------------------------------------------------------
// Type Definitions
// ---------------------------------------------------------------------------

/**
 * Configuration for the iframe authentication middleware.
 */
export interface IframeAuthOptions {
  /** Allowed origins for iframe embedding (frame-ancestors CSP) */
  allowedOrigins: string[];
  /** Whether to allow the page to be embedded in any iframe (not recommended) */
  allowAllOrigins?: boolean;
  /** Allowed origins for CORS (postMessage communication) */
  corsOrigins?: string[];
  /** Whether to use SameSite=None for session cookies (required for iframes) */
  sameSiteNone?: boolean;
  /** Session cookie name */
  sessionCookieName?: string;
  /** Whether session cookie should be Secure (HTTPS only) */
  secureCookie?: boolean;
  /** Whether session cookie should be HTTPOnly */
  httpOnly?: boolean;
  /** Session cookie max age in milliseconds */
  cookieMaxAge?: number;
  /** Enable silent token refresh via iframe */
  silentRefresh?: boolean;
  /** Silent refresh iframe path (used to detect and trigger refresh) */
  silentRefreshPath?: string;
  /** Origin validation function for postMessage events */
  originValidator?: (origin: string) => boolean;
  /** Whether to add the token response script for postMessage delivery */
  addTokenResponseScript?: boolean;
  /** Additional CSP directives */
  additionalCsp?: Record<string, string[]>;
}

/**
 * Post-message data structure for token exchange.
 */
export interface PostMessageTokenData {
  /** Message type identifier */
  type: 'sdd-token-response' | 'sdd-token-error' | 'sdd-token-refresh';
  /** Access token (JWT or opaque) */
  token?: string;
  /** Token expiration timestamp */
  expiresAt?: number;
  /** Error code if token exchange failed */
  error?: string;
  /** Error description */
  errorDescription?: string;
  /** Nonce to match request/response */
  nonce?: string;
}

// ---------------------------------------------------------------------------
// CSP / Security Header Configuration
// ---------------------------------------------------------------------------

/**
 * Build the Content-Security-Policy frame-ancestors directive.
 * Controls which origins can embed this page in an iframe.
 *
 * @param options - Iframe auth options
 * @returns CSP directive value
 */
function buildFrameAncestors(options: IframeAuthOptions): string {
  if (options.allowAllOrigins) {
    return '*';
  }

  const origins = options.allowedOrigins;
  if (origins.length === 0) {
    return "'none'";
  }

  return origins.join(' ');
}

/**
 * Build the complete Content-Security-Policy header value.
 *
 * @param options - Iframe auth options
 * @returns Full CSP header string
 */
function buildCspHeader(options: IframeAuthOptions): string {
  const directives: Record<string, string[]> = {
    'default-src': ["'self'"],
    'script-src': ["'self'", "'unsafe-inline'"],
    'style-src': ["'self'", "'unsafe-inline'"],
    'img-src': ["'self'", 'data:', 'https:'],
    'connect-src': ["'self'"],
    'frame-ancestors': [buildFrameAncestors(options)],
    'form-action': ["'self'"],
    'base-uri': ["'self'"],
    ...options.additionalCsp,
  };

  // Add CORS origins to connect-src for postMessage
  if (options.corsOrigins && options.corsOrigins.length > 0) {
    const existing = directives['connect-src'] ?? ["'self'"];
    directives['connect-src'] = [...existing, ...options.corsOrigins];
  }

  return Object.entries(directives)
    .map(([key, values]) => `${key} ${values.join(' ')}`)
    .join('; ');
}

// ---------------------------------------------------------------------------
// Session Cookie Configuration
// ---------------------------------------------------------------------------

/**
 * Generate session cookie configuration for cross-origin iframes.
 *
 * For iframe-based auth to work properly, the session cookie must:
 * - SameSite=None (to be sent in cross-origin iframes)
 * - Secure=true (required when SameSite=None)
 * - HTTPOnly=true (to prevent XSS cookie theft)
 * - Path=/ (available to all routes)
 *
 * @param options - Iframe auth options
 * @returns Session cookie config object
 */
export function getSessionCookieConfig(
  options: IframeAuthOptions,
): {
  name: string;
  secure: boolean;
  httpOnly: boolean;
  sameSite: 'none' | 'lax' | 'strict';
  maxAge: number;
  path: string;
} {
  return {
    name: options.sessionCookieName ?? 'sdd.session',
    secure: options.secureCookie ?? true,
    httpOnly: options.httpOnly ?? true,
    sameSite: options.sameSiteNone ?? true ? 'none' : 'lax',
    maxAge: options.cookieMaxAge ?? 3600000, // 1 hour default
    path: '/',
  };
}

// ---------------------------------------------------------------------------
// Origin Validation
// ---------------------------------------------------------------------------

/**
 * Validates that a postMessage origin is in the allowed list.
 *
 * @param origin - The origin from the postMessage event
 * @param options - Iframe auth options
 * @returns True if the origin is allowed
 */
function isValidOrigin(origin: string, options: IframeAuthOptions): boolean {
  if (options.originValidator) {
    return options.originValidator(origin);
  }

  if (options.allowAllOrigins) {
    return true;
  }

  return options.allowedOrigins.some((allowed) => {
    // Support wildcard subdomains: *.example.com
    if (allowed.startsWith('*.')) {
      const domain = allowed.slice(2);
      return origin.endsWith(domain) || origin === domain;
    }
    return origin === allowed;
  });
}

// ---------------------------------------------------------------------------
// Token Response Script for postMessage
// ---------------------------------------------------------------------------

/**
 * Generates the HTML/JS script that sends tokens via postMessage.
 * This script is injected when addTokenResponseScript is enabled,
 * allowing the parent window to receive the auth result.
 *
 * @param tokenData - Token data to send
 * @param targetOrigin - The expected parent origin
 * @returns Script HTML string
 */
function generateTokenResponseScript(
  tokenData: PostMessageTokenData,
): string {
  const json = JSON.stringify(tokenData);

  return `
<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>SDD Authentication</title>
</head>
<body>
  <p>Authentication complete. This window will close automatically.</p>
  <script>
    (function() {
      try {
        var data = ${json};
        // Send to all possible parent origins (the parent will filter)
        var origins = window.opener ? [window.opener.location.origin] : [];
        if (window.parent && window.parent !== window) {
          origins.push(window.parent.location.origin);
        }

        origins.forEach(function(origin) {
          if (origin && origin !== 'null') {
            window.parent.postMessage(data, origin);
          }
        });

        // Also try to send to the opener
        if (window.opener) {
          window.opener.postMessage(data, window.opener.location.origin);
        }

        // Auto-close after a short delay
        setTimeout(function() {
          window.close();
        }, 2000);
      } catch (e) {
        console.error('SDD Auth: Failed to send token via postMessage', e);
      }
    })();
  </script>
</body>
</html>`;
}

// ---------------------------------------------------------------------------
// Middleware Factory
// ---------------------------------------------------------------------------

/**
 * Creates Express middleware for iframe-based authentication flows.
 *
 * This middleware:
 * 1. Sets X-Frame-Options and CSP frame-ancestors headers
 * 2. Configures CORS for cross-origin iframe requests
 * 3. Handles postMessage token exchange
 * 4. Configures session cookies for cross-origin support
 * 5. Supports silent token refresh via hidden iframe
 *
 * Usage:
 * ```
 * app.use(createIframeAuthMiddleware({
 *   allowedOrigins: ['https://app.sdd-framework.com', 'https://admin.sdd-framework.com'],
 * }));
 * ```
 *
 * @param options - Middleware configuration
 * @returns Express middleware function
 */
export function createIframeAuthMiddleware(
  options: IframeAuthOptions,
): (req: Request, res: Response, next: NextFunction) => void {
  const {
    silentRefresh = false,
    silentRefreshPath = '/auth/silent-refresh',
    addTokenResponseScript = true,
    corsOrigins,
  } = options;

  return (req: Request, res: Response, next: NextFunction): void => {
    // ------------------------------------------------------------------
    // 1. X-Frame-Options Header
    // ------------------------------------------------------------------
    // Set X-Frame-Options as a secondary defense alongside CSP frame-ancestors.
    // CSP frame-ancestors takes precedence in modern browsers, but X-Frame-Options
    // provides backward compatibility.
    if (options.allowAllOrigins) {
      // ALLOWALL is deprecated; use ALLOW-FROM or remove header entirely.
      // We omit the header when allowing all — CSP frame-ancestors: * handles it.
    } else if (options.allowedOrigins.length === 0) {
      res.setHeader('X-Frame-Options', 'DENY');
    } else if (options.allowedOrigins.length === 1 && options.allowedOrigins[0]) {
      res.setHeader('X-Frame-Options', `ALLOW-FROM ${options.allowedOrigins[0]}`);
    } else {
      // Multiple allowed origins: SAMEORIGIN is the safest fallback
      // (CSP frame-ancestors handles the actual multi-origin policy)
      res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    }

    // ------------------------------------------------------------------
    // 2. Content-Security-Policy Header
    // ------------------------------------------------------------------
    const csp = buildCspHeader(options);
    res.setHeader('Content-Security-Policy', csp);

    // ------------------------------------------------------------------
    // 3. CORS Configuration
    // ------------------------------------------------------------------
    if (corsOrigins && corsOrigins.length > 0) {
      const origin = req.headers['origin'];

      if (typeof origin === 'string' && corsOrigins.includes(origin)) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Access-Control-Allow-Credentials', 'true');
        res.setHeader(
          'Access-Control-Allow-Methods',
          'GET, POST, PUT, DELETE, OPTIONS',
        );
        res.setHeader(
          'Access-Control-Allow-Headers',
          'Content-Type, Authorization, X-Requested-With',
        );
        res.setHeader('Access-Control-Max-Age', '86400');

        // Handle preflight requests
        if (req.method === 'OPTIONS') {
          res.status(204).end();
          return;
        }
      }
    }

    // ------------------------------------------------------------------
    // 4. Silent Token Refresh Handling
    // ------------------------------------------------------------------
    if (silentRefresh && req.path === silentRefreshPath) {
      // Silent refresh endpoint: used by a hidden iframe to detect
      // active sessions and renew tokens without user interaction.
      const state = (req.query['state'] as string) || uuidv4();
      const nonce = (req.query['nonce'] as string) || uuidv4();

      // If user has an active session, generate a new token response
      if (req.isAuthenticated && req.isAuthenticated()) {
        if (addTokenResponseScript) {
          const tokenData: PostMessageTokenData = {
            type: 'sdd-token-response',
            token: (req as Record<string, unknown>)['authToken'] as string,
            nonce,
          };

          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          res.send(generateTokenResponseScript(tokenData));
          return;
        }
      } else {
        // No active session: signal the parent to re-authenticate
        if (addTokenResponseScript) {
          const tokenData: PostMessageTokenData = {
            type: 'sdd-token-error',
            error: 'no_session',
            errorDescription: 'No active session. Please sign in again.',
            nonce,
          };

          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          res.send(generateTokenResponseScript(tokenData));
          return;
        }
      }
    }

    // ------------------------------------------------------------------
    // 5. Token Response for postMessage Delivery
    // ------------------------------------------------------------------
    if (addTokenResponseScript && req.path === '/auth/callback') {
      // After successful authentication, if the request came from an iframe,
      // inject a script to deliver the token via postMessage instead of
      // redirecting the parent window.
      const isIframe = req.headers['sec-fetch-dest'] === 'iframe';

      if (isIframe) {
        // We intercept after the passport strategy has run.
        // Override res.send to inject the postMessage script.
        const originalSend = res.send.bind(res);
        res.send = function (body?: unknown): Response {
          const tokenData: PostMessageTokenData = {
            type: 'sdd-token-response',
            token: (req as Record<string, unknown>)['authToken'] as string,
            expiresAt: Date.now() + 3600000,
          };

          const script = generateTokenResponseScript(tokenData);

          if (typeof body === 'string' && body.includes('</body>')) {
            body = body.replace('</body>', `${script}</body>`);
          } else {
            body = script;
          }

          return originalSend(body) as Response;
        };
      }
    }

    // ------------------------------------------------------------------
    // 6. Add security headers
    // ------------------------------------------------------------------
    // Prevent MIME type sniffing
    res.setHeader('X-Content-Type-Options', 'nosniff');

    // Referrer policy: only send referrer for same-origin
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');

    // Permissions policy: restrict sensitive features
    res.setHeader(
      'Permissions-Policy',
      'camera=(), microphone=(), geolocation=()',
    );

    // For iframe-specific routes, no caching
    if (req.path.startsWith('/auth/')) {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
    }

    next();
  };
}

/**
 * NestJS-compatible middleware class for iframe authentication.
 *
 * Usage:
 * ```
 * // In a NestJS module
 * export class AuthModule implements NestModule {
 *   configure(consumer: MiddlewareConsumer) {
 *     consumer
 *       .apply(IframeAuthMiddleware)
 *       .forRoutes('*');
 *   }
 * }
 * ```
 */
export class IframeAuthMiddleware {
  private readonly middleware: ReturnType<typeof createIframeAuthMiddleware>;

  constructor(options: IframeAuthOptions) {
    this.middleware = createIframeAuthMiddleware(options);
  }

  /**
   * Express middleware handler.
   */
  use(req: Request, res: Response, next: NextFunction): void {
    this.middleware(req, res, next);
  }
}

export default createIframeAuthMiddleware;