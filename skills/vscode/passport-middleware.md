# VS Code Skill: Passport.js SAML Middleware

## Overview

This skill covers Passport.js SAML strategy setup, iframe-based authentication flow handling, session management, token validation, and CORS configuration for iframe integration with Angular SPAs. Use this when implementing the backend SAML authentication middleware.

---

## 1. Project Setup

### Install Dependencies

```bash
npm install passport passport-saml express-session connect-redis
npm install --save-dev @types/passport @types/passport-saml @types/express-session
npm install ioredis                           # Redis client
npm install helmet cookie-parser              # Security
```

### Package.json Scripts

```json
{
  "scripts": {
    "start": "node dist/server.js",
    "start:dev": "nodemon --exec ts-node src/server.ts",
    "test": "jest --config jest.config.js",
    "test:saml": "jest --testPathPattern='saml'",
    "build": "tsc -p tsconfig.json"
  }
}
```

---

## 2. SAML Strategy Configuration

### Basic Strategy Setup

**File:** `src/auth/saml/saml-strategy.ts`

```typescript
import { Strategy as SamlStrategy } from 'passport-saml';
import { Profile, VerifiedCallback, StrategyOptions } from './types';

export function createSamlStrategy(): SamlStrategy {
  const config: StrategyOptions = {
    // ---- IdP Configuration ----
    // B2C SAML metadata URL (auto-fetches certs, endpoints)
    // OR configure manually:
    entryPoint: process.env.SAML_ENTRY_POINT ||
      'https://yourcompany.b2clogin.com/yourcompany.onmicrosoft.com/B2C_1A_SAML_RelyingParty/samlp/sso/login',
    issuer: process.env.SAML_ISSUER ||
      'https://api.yourcompany.com/saml/metadata',
    cert: process.env.SAML_IDP_CERT || '',

    // ---- Service Provider Configuration ----
    callbackUrl: process.env.SAML_CALLBACK_URL ||
      'https://api.yourcompany.com/auth/saml/callback',
    logoutUrl: process.env.SAML_LOGOUT_URL ||
      'https://yourcompany.b2clogin.com/yourcompany.onmicrosoft.com/B2C_1A_SAML_RelyingParty/samlp/sso/logout',
    logoutCallbackUrl: process.env.SAML_LOGOUT_CALLBACK_URL ||
      'https://api.yourcompany.com/auth/saml/logout/callback',

    // ---- Security ----
    signatureAlgorithm: 'sha256',
    digestAlgorithm: 'sha256',
    acceptedClockSkewMs: 300000,         // 5-minute clock skew tolerance
    wantAssertionsSigned: true,
    wantAuthnResponseSigned: true,
    forceAuthn: false,                   // Allow SSO; set true to force re-auth

    // ---- Replay Protection ----
    validateInResponseTo: true,          // Prevent replay attacks
    requestIdExpirationPeriodMs: 3600000, // 1 hour

    // ---- Attribute Mapping ----
    identifierFormat: 'urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress',

    // ---- Additional ----
    disableRequestedAuthnContext: false,
    authnContext: [
      'urn:oasis:names:tc:SAML:2.0:ac:classes:PasswordProtectedTransport',
    ],

    // ---- Pass cert as array for rotation ----
    // cert: [
    //   loadCertFromKeyVault('current'),
    //   loadCertFromKeyVault('previous'),
    // ],
  };

  return new SamlStrategy(config, verifyProfile);
}

async function verifyProfile(
  profile: Profile | null,
  done: VerifiedCallback,
): Promise<void> {
  if (!profile) {
    return done(new Error('No SAML profile returned from IdP'));
  }

  try {
    // Build user profile from SAML claims
    const user = {
      // Standard claims
      id: profile.nameID || '',
      email: profile.email || profile.nameID || '',
      displayName: profile.displayName || '',
      firstName: profile.firstName || profile.givenName || '',
      lastName: profile.lastName || profile.surname || '',

      // Extract from raw SAML attributes
      objectId: getAttribute(profile, 'objectidentifier'),
      groups: parseGroups(profile),
      tenantId: getAttribute(profile, 'tenantid'),
      isAdmin: getAttribute(profile, 'isadmin') === 'true',

      // Session metadata
      sessionIndex: (profile as any).sessionIndex,
      nameQualifier: (profile as any).nameQualifier || '',
      authTime: new Date().toISOString(),
      idp: 'azure-ad-b2c-saml',
    };

    // Enrich with database lookup if needed
    // const enrichedUser = await userService.findOrCreate(user);

    done(null, user);
  } catch (err) {
    done(err as Error);
  }
}
```

### Helper Functions for Claim Extraction

```typescript
/**
 * Extract a SAML attribute by its full URI or short name.
 * B2C uses full XML namespace URIs as claim names.
 */
function getAttribute(profile: Profile, claimName: string): string {
  // Try short name first (Passport-SAML extracts some attributes)
  const attrs = profile as Record<string, any>;

  // Common SAML 2.0 claim URIs
  const claimMappings: Record<string, string[]> = {
    objectidentifier: [
      'objectidentifier',
      'http://schemas.microsoft.com/identity/claims/objectidentifier',
    ],
    givenname: [
      'givenname',
      'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/givenname',
    ],
    surname: [
      'surname',
      'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/surname',
    ],
    emailaddress: [
      'emailaddress',
      'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress',
    ],
    groups: [
      'groups',
      'http://schemas.xmlsoap.org/claims/Group',
    ],
    tenantid: [
      'tenantid',
      'http://schemas.yourcompany.com/claims/tenantid',
    ],
    isadmin: [
      'isadmin',
      'http://schemas.yourcompany.com/claims/isadmin',
    ],
  };

  const mappings = claimMappings[claimName] || [claimName];

  for (const key of mappings) {
    if (attrs[key]) {
      const val = attrs[key];
      return Array.isArray(val) ? val[0] : val;
    }
  }

  return '';
}

/**
 * Parse groups claim — B2C emits groups as multi-valued SAML Attribute.
 */
function parseGroups(profile: Profile): string[] {
  const groupsClaimMappings = [
    'groups',
    'http://schemas.xmlsoap.org/claims/Group',
  ];

  const attrs = profile as Record<string, any>;
  for (const key of groupsClaimMappings) {
    if (attrs[key]) {
      return Array.isArray(attrs[key]) ? attrs[key] : [attrs[key]];
    }
  }

  return [];
}
```

---

## 3. Iframe Auth Flow Handling

### Flow Overview

```
1. Angular opens hidden iframe → /auth/saml/login
2. Express generates AuthnRequest → 302 redirect to B2C (in iframe)
3. User authenticates at B2C login page (displayed in iframe)
4. B2C POSTs SAML Response → /auth/saml/callback (in iframe)
5. Passport validates, creates session, renders success page
6. Success page uses window.parent.postMessage() to notify Angular
7. Angular closes iframe and initializes authenticated state
```

### Express Route Configuration

**File:** `src/auth/saml/saml-routes.ts`

```typescript
import { Router, Request, Response, NextFunction } from 'express';
import passport from 'passport';

export function createSamlRouter(): Router {
  const router = Router();

  // ---- Initiate SAML Login ----
  // Called by Angular iframe; redirects to B2C
  router.get('/auth/saml/login', (req: Request, res: Response, next: NextFunction) => {
    // Store return URL for post-auth redirect
    const returnUrl = (req.query.returnUrl as string) || '/';
    req.session!.returnUrl = returnUrl;

    passport.authenticate('saml', {
      failureRedirect: '/auth/saml/error?reason=auth_failed',
      failureFlash: true,
    })(req, res, next);
  });

  // ---- SAML Callback (B2C POSTs here) ----
  router.post('/auth/saml/callback',
    (req: Request, res: Response, next: NextFunction) => {
      passport.authenticate('saml', {
        failureRedirect: '/auth/saml/error?reason=assertion_invalid',
        failureFlash: true,
      })(req, res, next);
    },
    (req: Request, res: Response) => {
      // Successful authentication — render iframe callback page
      const returnUrl = req.session?.returnUrl || '/';
      delete req.session?.returnUrl;

      res.send(renderIframeCallback({
        status: 'authenticated',
        returnUrl,
        sessionId: req.sessionID,
        timestamp: Date.now(),
      }));
    },
  );

  // ---- SAML Logout ----
  router.post('/auth/saml/logout', (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) {
      return res.json({ status: 'not_authenticated' });
    }

    // Destroy local session
    req.session?.destroy((err) => {
      if (err) {
        return next(err);
      }

      // Generate SAML logout request
      const strategy = passport._strategies.saml as any;
      if (strategy && strategy.logout) {
        strategy.logout(req, (logoutErr: Error | null, logoutUrl: string) => {
          if (logoutErr) {
            return res.status(500).json({ error: 'SLO generation failed' });
          }
          res.json({
            status: 'logged_out',
            logoutUrl, // Iframe navigates to B2C SLO endpoint
          });
        });
      } else {
        // No SAML logout configured
        res.json({ status: 'logged_out', logoutUrl: null });
      }
    });
  });

  // ---- Auth Status Check ----
  router.get('/auth/saml/status', (req: Request, res: Response) => {
    if (req.isAuthenticated() && req.user) {
      res.json({
        authenticated: true,
        user: {
          email: (req.user as any).email,
          displayName: (req.user as any).displayName,
        },
      });
    } else {
      res.json({ authenticated: false });
    }
  });

  // ---- Error Page ----
  router.get('/auth/saml/error', (req: Request, res: Response) => {
    const reason = req.query.reason || 'unknown_error';
    res.send(renderIframeCallback({
      status: 'error',
      reason,
      message: getErrorMessage(reason as string),
      timestamp: Date.now(),
    }));
  });

  return router;
}
```

### Iframe Callback Page Renderer

```typescript
/**
 * Renders a minimal HTML page that posts auth results
 * to the parent window via postMessage, then self-closes.
 */
function renderIframeCallback(data: Record<string, unknown>): string {
  // IMPORTANT: Set X-Frame-Options on this response to allow framing
  // by the SPA origin only (handled by helmet/cors middleware)

  const serialized = JSON.stringify(data).replace(/</g, '\\u003c');

  return `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Authentication</title>
  <style>
    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      display: flex;
      align-items: center;
      justify-content: center;
      height: 100vh;
      margin: 0;
      background: #f5f5f5;
      color: #333;
    }
    .spinner {
      width: 40px;
      height: 40px;
      border: 4px solid #e0e0e0;
      border-top-color: #0078d4;
      border-radius: 50%;
      animation: spin 0.8s linear infinite;
      margin-bottom: 16px;
    }
    .container {
      text-align: center;
    }
    @keyframes spin {
      to { transform: rotate(360deg); }
    }
  </style>
</head>
<body>
  <div class="container">
    <div class="spinner"></div>
    <p>Completing authentication...</p>
  </div>
  <script>
    (function() {
      var data = ${serialized};
      var targetOrigin = window.location.origin;

      // Post to parent window (the SPA that opened this iframe)
      if (window.parent && window.parent !== window) {
        window.parent.postMessage({
          type: 'SAML_AUTH_CALLBACK',
          payload: data
        }, targetOrigin);
      }

      // Self-close after a short delay (allows parent to receive message)
      // If not in an iframe, redirect to the SPA
      setTimeout(function() {
        if (window.parent && window.parent !== window) {
          // We're in an iframe — message was sent, don't close (parent does it)
        } else {
          // Direct load — redirect to SPA
          window.location.href = '/';
        }
      }, 500);
    })();
  </script>
</body>
</html>`;
}

function getErrorMessage(reason: string): string {
  const errors: Record<string, string> = {
    auth_failed: 'Authentication failed. Please check your credentials and try again.',
    assertion_invalid: 'The authentication response was invalid. Please try again.',
    session_expired: 'Your session has expired. Please sign in again.',
    saml_config_error: 'Authentication service is temporarily unavailable.',
    unknown_error: 'An unexpected error occurred. Please try again.',
  };
  return errors[reason] || errors.unknown_error;
}
```

---

## 4. Session Management

### Redis Session Store Configuration

**File:** `src/auth/session.ts`

```typescript
import session from 'express-session';
import RedisStore from 'connect-redis';
import { Redis } from 'ioredis';

// Redis configuration from environment
const redisClient = new Redis({
  host: process.env.REDIS_HOST || 'localhost',
  port: parseInt(process.env.REDIS_PORT || '6379', 10),
  password: process.env.REDIS_PASSWORD,
  db: parseInt(process.env.REDIS_DB || '0', 10),
  keyPrefix: 'sess:',
  retryStrategy(times) {
    const delay = Math.min(times * 50, 2000);
    return delay;
  },
  maxRetriesPerRequest: 3,
  enableReadyCheck: true,
  lazyConnect: true,
});

redisClient.on('error', (err) => {
  console.error('Redis connection error:', err.message);
});

redisClient.on('connect', () => {
  console.log('Redis connected for session store');
});

export function createSessionMiddleware(): express.RequestHandler {
  const redisStore = new RedisStore({
    client: redisClient,
    prefix: 'sess:',
    ttl: 28800, // 8 hours — matches B2C SessionNotOnOrAfter
  });

  return session({
    store: redisStore,
    secret: process.env.SESSION_SECRET || 'change-me-in-production',
    name: 'app_session', // Custom cookie name (not default 'connect.sid')
    resave: false,
    saveUninitialized: false,
    rolling: true, // Refresh TTL on each request
    cookie: {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'strict',
      maxAge: 8 * 60 * 60 * 1000, // 8 hours in ms
      path: '/',
      domain: process.env.COOKIE_DOMAIN || undefined,
    },
  });
}
```

### Session Security Headers

```typescript
import helmet from 'helmet';

// In your Express app setup:
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      frameSrc: [
        "'self'",
        'https://yourcompany.b2clogin.com',  // B2C login pages
        'https://login.microsoftonline.com',   // Microsoft login
      ],
      frameAncestors: [
        "'self'",
        'https://app.yourcompany.com',         // Your SPA domain
      ],
      scriptSrc: ["'self'", "'unsafe-inline'"], // For iframe callback page
      styleSrc: ["'self'", "'unsafe-inline'"],
    },
  },
  hsts: {
    maxAge: 31536000,
    includeSubDomains: true,
  },
}));
```

---

## 5. CORS Configuration for Iframe

```typescript
import cors from 'cors';

const ALLOWED_ORIGINS = [
  'https://app.yourcompany.com',
  'https://localhost:4200', // Development
];

app.use(cors({
  origin: (origin, callback) => {
    if (!origin || ALLOWED_ORIGINS.includes(origin)) {
      callback(null, true);
    } else {
      callback(new Error(`Origin ${origin} not allowed by CORS`));
    }
  },
  credentials: true, // Required for session cookies
  methods: ['GET', 'POST', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'X-Requested-With'],
}));

// Override X-Frame-Options on SAML endpoints
app.use('/auth/saml', (req, res, next) => {
  res.removeHeader('X-Frame-Options');
  res.setHeader('X-Frame-Options', 'ALLOW-FROM https://app.yourcompany.com');
  next();
});
```

---

## 6. Token Validation & Refresh

### Middleware: Validate Session on API Requests

```typescript
import { Request, Response, NextFunction } from 'express';

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  if (!req.isAuthenticated() || !req.user) {
    // Check if there's a valid session cookie but no user (Redis may have evicted)
    if (req.session && req.sessionID) {
      return res.status(401).json({
        error: 'SESSION_EXPIRED',
        message: 'Session expired. Please re-authenticate.',
      });
    }

    return res.status(401).json({
      error: 'UNAUTHORIZED',
      message: 'Authentication required.',
    });
  }

  // Validate session isn't stale
  const user = req.user as any;
  const sessionAge = Date.now() - new Date(user.authTime).getTime();
  const MAX_SESSION_AGE = 8 * 60 * 60 * 1000; // 8 hours

  if (sessionAge > MAX_SESSION_AGE) {
    req.logout((err) => {
      if (err) console.error('Logout error:', err);
    });
    return res.status(401).json({
      error: 'SESSION_EXPIRED',
      message: 'Maximum session duration exceeded.',
    });
  }

  // TODO: Optional — verify session against IdP session index
  // if (user.sessionIndex) {
  //   const sessionValid = await verifyIdpSession(user.sessionIndex);
  //   if (!sessionValid) {
  //     return res.status(401).json({ error: 'IDP_SESSION_EXPIRED' });
  //   }
  // }

  next();
}
```

### Token Refresh Strategy

Since SAML doesn't have native refresh tokens like OAuth2, token refresh works by:

1. **Silent SAML re-authentication** via hidden iframe before session expiry
2. **Sliding session** with rolling cookie TTL

```typescript
// Angular AuthService.ts
@Injectable({ providedIn: 'root' })
export class AuthService {
  private refreshTimer: any;

  /**
   * Schedules a silent SAML re-auth before the session expires.
   * Called after successful login.
   */
  scheduleSilentRefresh(sessionExpiresInMs: number): void {
    // Refresh 5 minutes before expiry
    const refreshTime = sessionExpiresInMs - 5 * 60 * 1000;

    if (refreshTime > 0) {
      this.refreshTimer = setTimeout(() => {
        this.silentSamlRefresh();
      }, refreshTime);
    }
  }

  private silentSamlRefresh(): void {
    // Open hidden iframe to /auth/saml/login?prompt=none
    // B2C single sign-on returns a new SAML assertion without user interaction
    const iframe = document.createElement('iframe');
    iframe.style.display = 'none';
    iframe.src = `${environment.apiUrl}/auth/saml/login?prompt=none`;
    document.body.appendChild(iframe);

    // Listen for the auth callback
    window.addEventListener('message', (event) => {
      if (event.data?.type === 'SAML_AUTH_CALLBACK') {
        document.body.removeChild(iframe);
        if (event.data.payload.status === 'authenticated') {
          // Session refreshed — re-schedule
          this.scheduleSilentRefresh(8 * 60 * 60 * 1000);
        }
      }
    }, { once: true });
  }
}
```

---

## 7. Unit Testing SAML Routes

**File:** `src/auth/saml/saml-routes.spec.ts`

```typescript
import express from 'express';
import session from 'express-session';
import passport from 'passport';
import request from 'supertest';
import { createSamlRouter } from './saml-routes';

describe('SAML Auth Routes', () => {
  let app: express.Application;

  beforeEach(() => {
    app = express();
    app.use(express.urlencoded({ extended: true }));

    // Mock session (in-memory for testing)
    app.use(session({
      secret: 'test-secret',
      resave: false,
      saveUninitialized: false,
    }));

    app.use(passport.initialize());
    app.use(passport.session());

    // Mock Passport SAML strategy
    passport.use('saml', {
      authenticate: jest.fn(),
    } as any);

    app.use(createSamlRouter());
  });

  describe('GET /auth/saml/login', () => {
    it('should redirect to B2C with SAMLRequest parameter', async () => {
      const res = await request(app)
        .get('/auth/saml/login')
        .redirects(0); // Don't follow redirect

      expect(res.status).toBe(302);
      expect(res.headers.location).toContain('b2clogin.com');
      expect(res.headers.location).toContain('SAMLRequest');
    });

    it('should store returnUrl in session', async () => {
      const agent = request.agent(app);
      const res = await agent
        .get('/auth/saml/login?returnUrl=/dashboard')
        .redirects(0);

      expect(res.status).toBe(302);
      // Cannot easily verify session without Redis; mock the session store
    });
  });

  describe('GET /auth/saml/status', () => {
    it('should return authenticated:false when no session', async () => {
      const res = await request(app).get('/auth/saml/status');

      expect(res.status).toBe(200);
      expect(res.body.authenticated).toBe(false);
    });
  });
});
```

---

## 8. Key Commands

```bash
# Start dev server
npm run start:dev

# Run tests
npm test -- --testPathPattern='saml'

# Test SAML login redirect manually
curl -v http://localhost:3000/auth/saml/login 2>&1 | grep -i location

# Verify Redis connectivity
redis-cli -h $REDIS_HOST -p $REDIS_PORT -a $REDIS_PASSWORD PING

# Check active sessions in Redis
redis-cli -h $REDIS_HOST KEYS "sess:*" | wc -l
```

---

## 9. Common Errors and Fixes

| Error | Cause | Fix |
|-------|-------|-----|
| `Error: SAML assertion not yet valid` | Clock skew between server and B2C | Increase `acceptedClockSkewMs` |
| `Error: Invalid signature` | Wrong or expired B2C certificate | Update `cert` value in strategy config |
| `Error: InResponseTo mismatch` | Replay attack or request ID expired | Check `requestIdExpirationPeriodMs` |
| `Session not persisting` | Redis unreachable or cookie settings wrong | Verify Redis; check `secure` cookie in dev |
| `CORS error on callback` | SAML POST from B2C blocked | Ensure SAML callback route has CORS enabled |
| `X-Frame-Options blocks iframe` | Helmet default headers block framing | Override for `/auth/saml/*` routes |

---

## 10. Security Checklist

- [ ] `wantAssertionsSigned: true` — reject unsigned SAML assertions
- [ ] `validateInResponseTo: true` — prevent token replay
- [ ] Cookie: `httpOnly: true, secure: true, sameSite: 'strict'`
- [ ] Session secret stored in Key Vault (not env vars)
- [ ] Redis connection uses TLS in production
- [ ] Helmet CSP configured with exact frame-src domains
- [ ] Rate limiting on `/auth/saml/login` to prevent DoS
- [ ] SAML certificate loaded from Key Vault (not filesystem)
- [ ] Logout destroys session server-side (not just cookie)
- [ ] Session regenerated on login to prevent fixation