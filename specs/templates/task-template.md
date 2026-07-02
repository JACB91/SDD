# Task: [TASK-ID] [Task Title]

> **Plan Reference:** [plan-template.md](../plan-template.md)
> **Assigned To:** [Engineer Name]
> **Estimated Effort:** [N] days
> **Depends On:** [T-XX, T-YY] (or "None")
> **Blocks:** [T-ZZ] (or "None")
> **Status:** Todo | In Progress | Review | Done

---

## 1. Objective

### What

[Clear, one-paragraph description of what this task accomplishes. Be specific: mention files, modules, APIs, or infrastructure components.]

### Why

[Why this task matters in the context of the feature. What does it unblock? What value does it deliver?]

---

## 2. Files

### Files to Create

| File Path | Purpose |
|-----------|---------|
| `src/auth/saml-strategy.ts` | Passport SAML strategy configuration |
| `src/auth/saml-strategy.spec.ts` | Unit tests for SAML strategy |
| `src/auth/middleware/saml-auth.ts` | Express middleware for SAML endpoints |

### Files to Modify

| File Path | Changes |
|-----------|---------|
| `src/app.module.ts` | Import and register AuthModule |
| `package.json` | Add passport-saml, @node-saml/passport-saml dependencies |

### Files to Delete (if any)

| File Path | Reason |
|-----------|--------|
| None | — |

---

## 3. Step-by-Step Instructions

### Step 1: Install Dependencies

```bash
npm install passport-saml @node-saml/passport-saml
npm install --save-dev @types/passport-saml
```

### Step 2: Create SAML Strategy Configuration

**File:** `src/auth/saml-strategy.ts`

```typescript
import { Strategy as SamlStrategy, Profile, VerifiedCallback } from 'passport-saml';
import { Injectable } from '@nestjs/common';
import { AuthConfigService } from './auth-config.service';

@Injectable()
export class SamlStrategyFactory {
  constructor(private config: AuthConfigService) {}

  create(): SamlStrategy {
    return new SamlStrategy(
      {
        // Identity Provider metadata
        entryPoint: this.config.samlEntryPoint,
        issuer: this.config.samlIssuer,
        cert: this.config.idpCert,

        // Service Provider configuration
        callbackUrl: this.config.samlCallbackUrl,
        logoutUrl: this.config.samlLogoutUrl,
        logoutCallbackUrl: this.config.samlLogoutCallbackUrl,

        // Security settings
        signatureAlgorithm: 'sha256',
        digestAlgorithm: 'sha256',
        acceptedClockSkewMs: 300000, // 5 minutes
        wantAssertionsSigned: true,
        wantAuthnResponseSigned: true,
        forceAuthn: false,

        // Additional validation
        validateInResponseTo: true,
        requestIdExpirationPeriodMs: 3600000, // 1 hour
        disableRequestedAuthnContext: false,
      },
      this.verifyProfile.bind(this),
    );
  }

  private async verifyProfile(
    profile: Profile | null,
    done: VerifiedCallback,
  ): Promise<void> {
    // Validate and transform SAML profile
    if (!profile) {
      return done(new Error('No SAML profile returned'));
    }

    // Extract claims from SAML assertion
    const userProfile = {
      id: profile.nameID,
      email: profile.email,
      displayName: profile.displayName,
      firstName: profile.firstName,
      lastName: profile.lastName,
      groups: profile.groups || [],
      // Add custom claims from B2C
      // profile['http://schemas.xmlsoap.org/ws/2005/05/identity/claims/...']
    };

    return done(null, userProfile);
  }
}
```

### Step 3: Create Express Middleware for SAML Endpoints

**File:** `src/auth/middleware/saml-auth.ts`

```typescript
import { Router, Request, Response, NextFunction } from 'express';
import passport from 'passport';
import { SamlStrategyFactory } from '../saml-strategy';

export function createSamlRouter(strategyFactory: SamlStrategyFactory): Router {
  const router = Router();
  const strategy = strategyFactory.create();

  passport.use('saml', strategy);

  // Serialize user to session
  passport.serializeUser((user: any, done) => {
    done(null, {
      id: user.id,
      email: user.email,
      sessionCreatedAt: new Date().toISOString(),
    });
  });

  passport.deserializeUser((user: any, done) => {
    done(null, user);
  });

  // POST /auth/saml/callback — SAML response from IdP
  router.post(
    '/auth/saml/callback',
    (req: Request, res: Response, next: NextFunction) => {
      passport.authenticate('saml', {
        failureRedirect: '/auth/saml/error',
        failureFlash: true,
        session: true,
      })(req, res, next);
    },
    (req: Request, res: Response) => {
      // Successful authentication — return session info
      // This renders a page inside the iframe that posts back to parent
      res.send(renderIframeCallback({ status: 'success', user: req.user }));
    },
  );

  // POST /auth/saml/login — initiate SAML login
  router.post(
    '/auth/saml/login',
    passport.authenticate('saml', {
      failureRedirect: '/auth/saml/error',
      failureFlash: true,
    }),
  );

  // POST /auth/saml/logout
  router.post('/auth/saml/logout', (req: Request, res: Response) => {
    const samlStrategy = passport._strategies.saml as any;
    samlStrategy.logout(req, (err: Error | null, logoutUrl: string) => {
      if (err) {
        return res.status(500).json({ error: 'Logout failed' });
      }
      req.logout((logoutErr) => {
        if (logoutErr) {
          return res.status(500).json({ error: 'Session clear failed' });
        }
        res.json({ logoutUrl });
      });
    });
  });

  return router;
}

function renderIframeCallback(data: Record<string, unknown>): string {
  return `
    <!DOCTYPE html>
    <html>
    <head><title>Auth Callback</title></head>
    <body>
      <script>
        window.parent.postMessage(
          ${JSON.stringify(JSON.stringify(data))},
          window.location.origin
        );
      </script>
    </body>
    </html>
  `;
}
```

### Step 4: Configure CORS for Iframe

In `src/main.ts` or Express app config:

```typescript
app.use((req: Request, res: Response, next: NextFunction) => {
  // Allow the SPA origin to frame the auth pages
  res.setHeader('Content-Security-Policy',
    "frame-ancestors 'self' https://your-app.example.com");
  res.setHeader('X-Frame-Options',
    'ALLOW-FROM https://your-app.example.com');
  next();
});
```

### Step 5: Write Unit Tests

**File:** `src/auth/saml-strategy.spec.ts`

```typescript
import { SamlStrategyFactory } from './saml-strategy';

describe('SamlStrategyFactory', () => {
  let factory: SamlStrategyFactory;
  let mockConfig: any;

  beforeEach(() => {
    mockConfig = {
      samlEntryPoint: 'https://login.example.com/saml2/sso',
      samlIssuer: 'https://sp.example.com/saml/metadata',
      idpCert: '-----BEGIN CERTIFICATE-----\nMOCK\n-----END CERTIFICATE-----',
      samlCallbackUrl: 'https://api.example.com/auth/saml/callback',
      samlLogoutUrl: 'https://login.example.com/saml2/slo',
      samlLogoutCallbackUrl: 'https://api.example.com/auth/saml/logout/callback',
    };
    factory = new SamlStrategyFactory(mockConfig);
  });

  it('should create a SAML strategy with correct entryPoint', () => {
    const strategy = factory.create();
    expect(strategy).toBeDefined();
  });

  it('should require signed assertions', () => {
    const strategy = factory.create();
    // Verify strategy options include signature validation
  });

  it('should reject verification when profile is null', async () => {
    // Access private verifyProfile (test via reflection or indirect means)
  });

  it('should extract all expected claims from SAML profile', () => {
    const mockProfile = {
      nameID: 'user-123',
      email: 'user@example.com',
      displayName: 'Test User',
      firstName: 'Test',
      lastName: 'User',
      groups: ['admin', 'users'],
    };
    // Verify transformation logic
  });
});
```

---

## 4. Verification

### 4.1 Manual Testing

1. **Prerequisites:** Running B2C tenant, valid SAML certificate in Key Vault
2. Start local server: `npm run start:dev`
3. Open `http://localhost:4200` (Angular app)
4. Click "Sign In" — observe iframe opens, redirected to B2C login page
5. Enter valid credentials — observe SAML callback, session created
6. Check browser DevTools → Application → Cookies:
   - Cookie present with `Secure`, `HttpOnly`, `SameSite=Strict`
7. Click "Sign Out" — observe session cleared, redirect to B2C logout

### 4.2 Error Scenarios

| Scenario | Expected Behavior |
|----------|------------------|
| Tampered SAML signature | `401 Signature validation failed` |
| Expired SAML assertion | `401 Assertion expired` |
| Invalid audience | `401 Audience mismatch` |
| Missing required claim | `400 Missing required claim: email` |
| Redis unavailable | Circuit breaker opens, `503 Service unavailable` |

### 4.3 Automated Tests

```bash
# Run unit tests
npm test -- --testPathPattern='saml-strategy'

# Run integration tests
npm run test:e2e -- --testPathPattern='saml-auth'

# Check coverage
npm test -- --coverage
```

### 4.4 Checklist

- [ ] SAML strategy creates valid AuthnRequest
- [ ] SAML response signature is validated
- [ ] Audience restriction is enforced
- [ ] NotBefore/NotOnOrAfter conditions are validated
- [ ] Session is created with correct cookie attributes
- [ ] Logout clears session server-side
- [ ] Unit test coverage ≥ 90%
- [ ] Integration test passes with mock IdP
- [ ] No secrets or certificates hardcoded

---

## 5. Notes & Gotchas

- **Key Rotation:** When B2C certificate is rotated, update in Key Vault; strategy reads fresh on each request via config service (don't cache cert indefinitely)
- **Clock Skew:** SAML NotBefore/NotOnOrAfter enforcement allows 5-minute clock skew (`acceptedClockSkewMs`)
- **InResponseTo:** Enabled to prevent replay attacks; requires session-backed request ID tracking
- **NameID Format:** B2C defaults to `urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress` — confirm in custom policy
- **Encoding:** SAML responses from B2C are base64-encoded; passport-saml handles decoding internally

---

## 6. Code Review Checklist

- [ ] No hardcoded secrets, credentials, or connection strings
- [ ] All SAML options documented with inline comments
- [ ] Error handling returns proper HTTP status codes (not 200 with error body)
- [ ] Logging includes correlation IDs for tracing across SAML flow
- [ ] CORS headers allow iframe from production domain only
- [ ] Session timeout aligns with SAML `SessionNotOnOrAfter`
- [ ] No `any` types in profile transformation (use proper interfaces)