# SDD Architecture

## System Overview

The SDD framework implements a SAML 2.0 authentication flow using Azure AD B2C as the Identity Provider (IdP), with a Passport.js middleware acting as the bridge between B2C and frontend applications.

## High-Level Architecture

```
┌─────────────────────────────────────────────────────────┐
│                      User Browser                        │
│  ┌──────────────┐         ┌─────────────────────────┐   │
│  │  Angular App  │◄──────►│  Hidden iframe           │   │
│  │  (SPA)        │ postMsg│  (Silent Refresh / Auth) │   │
│  └──────┬───────┘         └───────────┬─────────────┘   │
└─────────┼─────────────────────────────┼─────────────────┘
          │ HTTPS                       │ HTTPS
          ▼                             ▼
┌─────────────────────────────────────────────────────────┐
│              Passport Middleware (NestJS / .NET)          │
│  ┌──────────┐  ┌───────────┐  ┌────────────────────┐    │
│  │ SAML     │  │ Session   │  │ Token Adapter       │    │
│  │ Strategy │  │ Manager   │  │ (SAML→JWT)          │    │
│  └────┬─────┘  └───────────┘  └────────────────────┘    │
│       │ SAML Redirect                                     │
└───────┼──────────────────────────────────────────────────┘
        │
        ▼
┌─────────────────────────────────────────────────────────┐
│              Azure AD B2C Tenant                          │
│  ┌──────────────────────────────────────────────────┐    │
│  │  Custom Policies (SAML 2.0)                       │    │
│  │  ┌──────────────┐  ┌──────────────┐  ┌────────┐ │    │
│  │  │TrustFramework│─►│ Extensions   │─►│SignUp/ │ │    │
│  │  │Base          │  │ (SAML Claims)│  │SignIn  │ │    │
│  │  └──────────────┘  └──────────────┘  └────┬───┘ │    │
│  │                                           │     │    │
│  │  ┌────────────────────────────────────────┘     │    │
│  │  │  SAML RelyingParty (App Integration)         │    │
│  │  └──────────────────────────────────────────────┘    │
│  └──────────────────────────────────────────────────────┘
└─────────────────────────────────────────────────────────┘
```

## Authentication Flow

### 1. Sign-In Flow
1. User clicks "Login" in Angular app
2. Angular opens hidden iframe with B2C authorize URL (SAML request)
3. B2C SignUpOrSignin policy renders login page in iframe
4. User authenticates (local account, social, or federated)
5. B2C generates SAML 2.0 assertion, POSTs to ACS endpoint on middleware
6. Passport SAML strategy validates assertion (signature, issuer, audience, time window)
7. Token adapter converts SAML claims to JWT session
8. Middleware returns session cookie + JWT to iframe
9. Iframe sends token to parent Angular app via postMessage
10. Angular stores JWT, attaches to API requests via interceptor

### 2. Silent Token Refresh
1. Angular detects token expiring (via interceptor or timer)
2. Loads silent-refresh component in hidden iframe with `prompt=none`
3. B2C checks existing session cookie, issues new SAML assertion
4. Same postMessage flow for new token

### 3. Single Logout (SLO)
1. User clicks logout
2. Angular calls middleware `/logout` endpoint
3. Middleware sends SAML LogoutRequest to B2C
4. B2C terminates session, redirects back
5. Middleware clears local session
6. Angular clears stored tokens

## Component Design

### Angular Frontend
- **AuthInterceptor**: Attaches Bearer token, handles 401/refresh
- **IframeAuthService**: Orchestrates login/logout/refresh via iframe + postMessage
- **SilentRefreshComponent**: Hidden iframe for silent token renewal

### Passport Middleware (Node.js)
- **SamlStrategy**: Passport.js SAML 2.0 strategy, validates assertions
- **AzureAdStrategy**: Bearer token validation for API endpoints
- **IframeAuthMiddleware**: CSP/CORS headers, postMessage handling, cookie config
- **SessionMiddleware**: Express-session with Redis/Memory store
- **TokenAdapter**: SAML ↔ JWT conversion, token caching, rotation

### .NET Backend
- **SamlAuthenticationMiddleware**: OWIN/Katana SAML middleware using SustainSys.Saml2
- **ClaimsTransformation**: Maps SAML claims to application identity

### NestJS Backend
- **AuthModule**: Bundles Passport, JWT, SAML strategy
- **SamlGuard**: Triggers SAML auth flow
- **AzureAdStrategy**: Validates Azure AD JWT tokens

## Security Considerations

| Concern | Mitigation |
|---------|-----------|
| SAML assertion replay | Validate NotOnOrAfter, cache assertion IDs |
| Token theft | HTTPOnly + Secure cookies, short JWT expiry |
| XSS in iframe | CSP `frame-ancestors 'self'`, X-Frame-Options |
| CSRF | SameSite cookies, CSRF token on state-changing endpoints |
| Certificate expiry | Terraform-managed key rotation, monitoring |
| Secret leakage | Key Vault references, Terraform sensitive vars |

## Observability (Dynatrace)

- **Angular**: Dynatrace RUM JavaScript tag, custom user actions for login/logout
- **Node.js**: @dynatrace/oneagent for auto-instrumentation, OpenTelemetry spans for SAML processing
- **.NET**: Dynatrace OneAgent on server, custom request attributes for auth events
- **Dashboards**: Auth success/failure rates, token refresh latency, SAML assertion processing time
