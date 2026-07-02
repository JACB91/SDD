/**
 * @fileoverview Session Middleware for SDD Authentication
 *
 * Express-session configuration with Redis store support and in-memory fallback.
 * Handles session lifecycle, serialization/deserialization of user objects,
 * and secure cookie settings for production environments.
 *
 * @module middleware/session.middleware
 */

import session, { SessionOptions, Store } from 'express-session';
import { Request, Response, NextFunction } from 'express';
import { EventEmitter } from 'events';

// Conditionally import Redis/connect-redis (graceful fallback if not installed)
let RedisStore: new (options: Record<string, unknown>) => Store | undefined;
let Redis: unknown;

try {
  const connectRedis = require('connect-redis');
  RedisStore = connectRedis.default ?? connectRedis;
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  Redis = require('ioredis');
} catch {
  // Redis not available; will use MemoryStore fallback
  RedisStore = undefined;
  Redis = undefined;
}

// ---------------------------------------------------------------------------
// Type Definitions
// ---------------------------------------------------------------------------

/**
 * User data stored in the session.
 * Leverages discriminated union for different auth providers.
 */
export interface SessionUser {
  /** Unique user identifier */
  id: string;
  /** User email address */
  email: string;
  /** Display name */
  displayName: string;
  /** Auth provider that authenticated the user */
  provider: 'saml' | 'azure-ad' | 'local';
  /** Provider-specific user ID */
  providerId: string;
  /** Login timestamp */
  loginAt: number;
  /** Session last activity timestamp */
  lastActivityAt: number;
  /** IP address at login time */
  loginIp: string;
  /** User agent at login time */
  loginUserAgent: string;
  /** Custom claims / metadata */
  metadata?: Record<string, unknown>;
}

/**
 * Extended Express session data (augmented via declaration merging).
 */
declare module 'express-session' {
  interface SessionData {
    /** Authenticated user object */
    user?: SessionUser;
    /** Last activity timestamp (for session timeout) */
    lastActivity?: number;
    /** Session creation timestamp */
    createdAt?: number;
    /** SAML-specific: the InResponseTo value for assertion tracking */
    samlInResponseTo?: string;
    /** SAML-specific: the relay state */
    samlRelayState?: string;
    /** CSRF token for form submissions */
    csrfToken?: string;
    /** Return-to URL after authentication */
    returnTo?: string;
  }
}

/**
 * Session middleware configuration options.
 */
export interface SessionMiddlewareOptions {
  /** Session secret key (required, use a long random string in production) */
  secret: string;
  /** Session cookie name (default: 'sdd.session') */
  cookieName?: string;
  /** Session max age in milliseconds (default: 1 hour = 3600000) */
  maxAge?: number;
  /** Whether to use secure cookies (HTTPS only, default: true in production) */
  secureCookie?: boolean;
  /** Session cookie SameSite attribute (default: 'lax') */
  sameSite?: 'none' | 'lax' | 'strict';
  /** Whether to enable rolling sessions (reset expiry on activity) */
  rolling?: boolean;
  /** Whether to save uninitialized sessions (default: false) */
  saveUninitialized?: boolean;
  /** Whether to resave sessions that were not modified (default: false) */
  resave?: boolean;
  /** Redis connection URL (optional; if provided, uses RedisStore) */
  redisUrl?: string;
  /** Redis connection options */
  redisOptions?: {
    host?: string;
    port?: number;
    password?: string;
    db?: number;
    tls?: boolean;
    connectTimeout?: number;
    retryStrategy?: (times: number) => number | void;
  };
  /** Enable session event emitter for external listeners */
  enableEvents?: boolean;
  /** Cookie domain for session cookie */
  cookieDomain?: string;
  /** Cookie path (default: '/') */
  cookiePath?: string;
}

// ---------------------------------------------------------------------------
// Event Emitter
// ---------------------------------------------------------------------------

/**
 * Session events for external monitoring and logging.
 */
class SessionEventEmitter extends EventEmitter {
  constructor() {
    super();
  }

  /** Emitted when a new session is created. */
  emitSessionCreated(sessionId: string, userId: string): void {
    this.emit('session:created', { sessionId, userId, timestamp: Date.now() });
  }

  /** Emitted when a session is destroyed. */
  emitSessionDestroyed(sessionId: string, userId: string): void {
    this.emit('session:destroyed', { sessionId, userId, timestamp: Date.now() });
  }

  /** Emitted when a session expires. */
  emitSessionExpired(sessionId: string, userId: string): void {
    this.emit('session:expired', { sessionId, userId, timestamp: Date.now() });
  }

  /** Emitted when a session is refreshed. */
  emitSessionRefreshed(sessionId: string, userId: string): void {
    this.emit('session:refreshed', { sessionId, userId, timestamp: Date.now() });
  }
}

const sessionEvents = new SessionEventEmitter();

// ---------------------------------------------------------------------------
// Store Selection
// ---------------------------------------------------------------------------

/**
 * Creates the appropriate session store based on configuration.
 *
 * @param options - Session middleware options
 * @returns Session store instance, or undefined for MemoryStore
 */
function createSessionStore(
  options: SessionMiddlewareOptions,
): Store | undefined {
  if (options.redisUrl && RedisStore && Redis) {
    try {
      const RedisClass = Redis as new (config: Record<string, unknown>) => unknown;
      const client = new RedisClass({
        ...(options.redisOptions ?? {}),
        ...(options.redisUrl ? getRedisConfigFromUrl(options.redisUrl) : {}),
        enableOfflineQueue: false,
        lazyConnect: true,
        retryStrategy: options.redisOptions?.retryStrategy ?? ((times: number) => {
          if (times > 10) {
            return undefined; // Stop retrying
          }
          return Math.min(times * 200, 3000);
        }),
      });

      // Attempt connection
      (client as EventEmitter).on('error', (err: Error) => {
        console.error('[Session] Redis connection error:', err.message);
      });

      (client as EventEmitter).on('connect', () => {
        console.info('[Session] Connected to Redis session store');
      });

      return new RedisStore({
        client,
        ttl: options.maxAge ? Math.floor(options.maxAge / 1000) : 3600,
        prefix: 'sdd:sess:',
      });
    } catch (error) {
      console.warn(
        '[Session] Failed to initialize Redis session store, falling back to memory store:',
        error instanceof Error ? error.message : error,
      );
      return undefined;
    }
  }

  if (process.env['NODE_ENV'] === 'production') {
    console.warn(
      '[Session] WARNING: Using MemoryStore in production is not recommended. ' +
        'Configure redisUrl for a Redis-backed session store.',
    );
  }

  return undefined;
}

/**
 * Parses a Redis URL into connection options.
 *
 * @param url - Redis connection URL (redis://user:pass@host:port/db)
 * @returns Redis connection options
 */
function getRedisConfigFromUrl(url: string): Record<string, unknown> {
  try {
    const parsed = new URL(url);

    return {
      host: parsed.hostname || '127.0.0.1',
      port: parseInt(parsed.port || '6379', 10),
      password: parsed.password || undefined,
      db: parsed.pathname ? parseInt(parsed.pathname.slice(1), 10) : 0,
      tls: parsed.protocol === 'rediss:',
    };
  } catch {
    console.error('[Session] Invalid Redis URL, using defaults');
    return {};
  }
}

// ---------------------------------------------------------------------------
// User Serialization / Deserialization
// ---------------------------------------------------------------------------

/**
 * Serializes the user object for session storage.
 * Reduces the user to minimal identifiable information.
 *
 * @param user - The authenticated user
 * @returns Serializable session data
 */
export function serializeUser(user: Express.User | SessionUser): SessionUser {
  const sessionUser = user as SessionUser;

  return {
    id: sessionUser.id,
    email: sessionUser.email,
    displayName: sessionUser.displayName,
    provider: sessionUser.provider ?? 'local',
    providerId: sessionUser.providerId ?? sessionUser.id,
    loginAt: sessionUser.loginAt ?? Date.now(),
    lastActivityAt: Date.now(),
    loginIp: sessionUser.loginIp ?? '',
    loginUserAgent: sessionUser.loginUserAgent ?? '',
    metadata: sessionUser.metadata ?? {},
  };
}

/**
 * Deserializes the user from session data.
 * Used to reconstruct the user object on each request.
 *
 * @param sessionData - The stored session user data
 * @returns Reconstructed user object
 */
export function deserializeUser(sessionData: SessionUser): Express.User {
  // Validate session hasn't expired based on lastActivity
  const maxIdleTime = 3600000; // 1 hour max idle time
  const now = Date.now();
  const idleTime = now - (sessionData.lastActivityAt ?? now);

  if (idleTime > maxIdleTime) {
    throw new Error('Session expired due to inactivity');
  }

  return {
    ...sessionData,
    lastActivityAt: now,
  } as Express.User;
}

// ---------------------------------------------------------------------------
// Middleware Factory
// ---------------------------------------------------------------------------

/**
 * Creates Express session middleware configured for SDD authentication.
 *
 * Usage:
 * ```
 * const sessionMiddleware = createSessionMiddleware({
 *   secret: process.env.SESSION_SECRET || 'dev-secret-change-me',
 *   redisUrl: process.env.REDIS_URL,
 *   secureCookie: process.env.NODE_ENV === 'production',
 * });
 * app.use(sessionMiddleware);
 * ```
 *
 * @param options - Session middleware configuration
 * @returns Express session middleware function
 */
export function createSessionMiddleware(
  options: SessionMiddlewareOptions,
): ReturnType<typeof session> {
  const {
    secret,
    cookieName = 'sdd.session',
    maxAge = 3600000,
    secureCookie = process.env['NODE_ENV'] === 'production',
    sameSite = 'lax',
    rolling = true,
    saveUninitialized = false,
    resave = false,
    cookieDomain,
    cookiePath = '/',
    enableEvents = false,
  } = options;

  // Create the session store
  const store = createSessionStore(options);

  const sessionConfig: SessionOptions = {
    name: cookieName,
    secret,
    store,
    saveUninitialized,
    resave,
    rolling,
    cookie: {
      maxAge,
      secure: secureCookie,
      sameSite,
      httpOnly: true,
      domain: cookieDomain,
      path: cookiePath,
      // Mark as signed
      signed: true,
    },
    // Unset session cookie when session is destroyed
    unset: 'destroy',
  };

  const sessionMiddleware = session(sessionConfig);

  // Wrap middleware to add session lifecycle events and activity tracking
  return (req: Request, res: Response, next: NextFunction): void => {
    sessionMiddleware(req, res, (err?: unknown) => {
      if (err) {
        return next(err);
      }

      // Track session creation
      if (req.session && !req.session.createdAt) {
        req.session.createdAt = Date.now();
        req.session.lastActivity = Date.now();

        if (enableEvents && req.sessionID) {
          const userId = (req.user as SessionUser | undefined)?.id ?? 'anonymous';
          sessionEvents.emitSessionCreated(req.sessionID, userId);
        }
      }

      // Track activity on each request
      if (req.session) {
        req.session.lastActivity = Date.now();

        // Update user's last activity if authenticated
        if (req.session.user) {
          req.session.user.lastActivityAt = Date.now();
        }
      }

      // Listen for session destruction (logout)
      if (enableEvents) {
        req.on('sessionDestroyed', () => {
          if (req.sessionID) {
            const userId = req.session?.user?.id ?? 'unknown';
            sessionEvents.emitSessionDestroyed(req.sessionID, userId);
          }
        });
      }

      next();
    });
  } as ReturnType<typeof session>;
}

// ---------------------------------------------------------------------------
// Session Helper Functions
// ---------------------------------------------------------------------------

/**
 * Checks if a session is still valid based on activity timeout.
 *
 * @param sessionUser - The session user data
 * @param maxIdleMs - Maximum idle time in milliseconds
 * @returns True if the session is still valid
 */
export function isSessionActive(
  sessionUser: SessionUser | undefined,
  maxIdleMs = 3600000,
): boolean {
  if (!sessionUser) {
    return false;
  }

  const idleTime = Date.now() - (sessionUser.lastActivityAt ?? 0);
  return idleTime < maxIdleMs;
}

/**
 * Updates the last activity timestamp on the session.
 *
 * @param req - Express request object
 */
export function touchSession(req: Request): void {
  if (req.session) {
    req.session.lastActivity = Date.now();

    if (req.session.user) {
      req.session.user.lastActivityAt = Date.now();
    }
  }
}

/**
 * Destroys the current session (used for logout).
 *
 * @param req - Express request object
 * @param res - Express response object
 * @returns Promise that resolves when session is destroyed
 */
export function destroySession(req: Request, res: Response): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (!req.session) {
      resolve();
      return;
    }

    // Clear the session cookie
    res.clearCookie(req.session.cookie.name || 'sdd.session', {
      path: req.session.cookie.path,
      domain: req.session.cookie.domain,
      secure: req.session.cookie.secure,
      httpOnly: req.session.cookie.httpOnly,
      sameSite: req.session.cookie.sameSite as 'lax' | 'strict' | 'none' | undefined,
    });

    // Destroy the session
    req.session.destroy((err) => {
      if (err) {
        reject(err);
      } else {
        resolve();
      }
    });
  });
}

// ---------------------------------------------------------------------------
// NestJS-Compatible Middleware Class
// ---------------------------------------------------------------------------

/**
 * NestJS-compatible session middleware class.
 *
 * Usage:
 * ```
 * // In a NestJS module
 * export class AppModule implements NestModule {
 *   configure(consumer: MiddlewareConsumer) {
 *     consumer
 *       .apply(SessionMiddleware)
 *       .forRoutes('*');
 *   }
 * }
 * ```
 */
export class SessionMiddleware {
  private readonly middleware: ReturnType<typeof createSessionMiddleware>;

  constructor(options: SessionMiddlewareOptions) {
    this.middleware = createSessionMiddleware(options);
  }

  /**
   * Express middleware handler.
   */
  use(req: Request, res: Response, next: NextFunction): void {
    this.middleware(req, res, next);
  }
}

// Export the event emitter for external subscription
export { sessionEvents };

export default createSessionMiddleware;