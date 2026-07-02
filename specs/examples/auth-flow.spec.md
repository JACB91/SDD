# Feature Specification: SAML 2.0 Authentication Flow with Azure AD B2C

> **Status:** Draft
> **Author:** Auth Platform Team
> **Created:** 2026-07-01
> **Last Updated:** 2026-07-01
> **JIRA/Epic:** AUTH-420
> **Priority:** P0

---

## 1. Overview

### 1.1 Problem Statement

The application currently supports OpenID Connect authentication but must extend support to SAML 2.0 for enterprise customers who federate through Azure AD B2C with SAML-based identity providers. The auth flow must work within an iframe to avoid full-page redirects that disrupt the single-page application (SPA) user experience. Without SAML support, enterprise customers using legacy SAML IdPs cannot integrate.

### 1.2 Proposed Solution

Implement a complete SAML 2.0 authentication flow using Azure AD B2C as the identity provider with custom policies. The backend will use Passport.js with the SAML strategy to validate assertions. The frontend will embed the auth flow in a hidden iframe and communicate auth results to the parent SPA via `postMessage`. Session management will use Redis for horizontal scalability, and token refresh will be transparent.

### 1.3 Scope

**In Scope:**
- SAML 2.0 Service Provider (SP) initiated login via Azure AD B2C
- Passport.js middleware for SAML assertion validation
- Iframe-based auth flow with postMessage to parent SPA
- SAML single logout (SLO)
- Silent token refresh
- Custom B2C policies for SAML IdP configuration
- Dynatrace instrumentation for auth observability

**Out of Scope:**
- IdP-initiated SAML flow (phase 2)
- SAML attribute query (phase 2)
- Multiple IdP federation (single B2C tenant)
- Just-in-time user provisioning
- Social identity providers via B2C (existing OIDC flow handles this)

### 1.4 Success Metrics

| Metric | Current Baseline | Target | Measurement Method |
|--------|-----------------|--------|-------------------|
| SAML login success rate | N/A (new) | 99.5% | Dynatrace custom metric |
| SAML login P95 latency | N/A (new) | < 3s end-to-end | Dynatrace RUM |
| Token validation P95 | N/A (new) | < 100ms | Application Insights |
| SAML validation error rate | N/A (new) | < 0.1% | Dynatrace |

---

## 2. User Stories

### Primary Personas

| Persona | Description | Role |
|---------|-------------|------|
| Enterprise User | Employee of a customer company using SAML IdP | Consumer |
| B2C Administrator | Person managing Azure AD B2C tenant | Operator |
| Platform Developer | Engineer building auth infrastructure | Builder |

### Stories

#### US-1: Enterprise User Signs In Via SAML
**As a** Enterprise User
**I want** to sign in to the application using my company's SAML identity provider
**So that** I can access the application without creating a separate account

**Acceptance Criteria:**
- [ ] **AC-1:** User clicks "Sign In" and sees the corporate login page in an iframe overlay within 2 seconds
- [ ] **AC-2:** After successful SAML authentication, the user is signed in to the SPA without a full-page reload
- [ ] **AC-3:** If SAML authentication fails, a clear error message is displayed in the iframe (not a blank page or raw error)
- [ ] **AC-4:** The user's SAML attributes (email, name, groups) are populated in the application profile

**Priority:** Must Have
**Story Points:** 13

#### US-2: Token Refresh Without Re-Authentication
**As a** Enterprise User
**I want** my session to stay active during my workday
**So that** I am not interrupted to re-authenticate every 15 minutes

**Acceptance Criteria:**
- [ ] **AC-1:** Access token is silently refreshed before expiry without user interaction
- [ ] **AC-2:** Silent refresh failure triggers graceful re-authentication prompt
- [ ] **AC-3:** Refresh does not cause visible iframe or page flicker

**Priority:** Must Have
**Story Points:** 8

#### US-3: Single Logout Across All Tabs
**As a** Enterprise User
**I want** signing out from one tab to sign me out everywhere
**So that** I can securely end my session regardless of how many tabs I have open

**Acceptance Criteria:**
- [ ] **AC-1:** Logout from any tab clears session across all tabs
- [ ] **AC-2:** SAML SLO request is sent to B2C to terminate IdP session
- [ ] **AC-3:** After logout, accessing a protected route redirects to login

**Priority:** Should Have
**Story Points:** 5

#### US-4: SAML Policy Configuration
**As a** B2C Administrator
**I want** to deploy and manage SAML custom policies via Terraform
**So that** policy changes are version-controlled and auditable

**Acceptance Criteria:**
- [ ] **AC-1:** Custom policies uploaded via Terraform with azurerm provider
- [ ] **AC-2:** Policy validation errors are caught during terraform plan
- [ ] **AC-3:** Certificate rotation updates policies without manual intervention

**Priority:** Must Have
**Story Points:** 5

---

## 3. Acceptance Criteria (Cross-Cutting)

- [ ] **AC-SYS-1:** SAML flow works on Chrome, Firefox, Safari, Edge (latest 2 versions)
- [ ] **AC-SYS-2:** Iframe auth is responsive on mobile viewports down to 320px
- [ ] **AC-SYS-3:** All SAML responses validated per OWASP SAML Security Cheat Sheet
- [ ] **AC-SYS-4:** No PII in browser console or URL query parameters
- [ ] **AC-SYS-5:** Graceful degradation when B2C is unreachable (show "Service temporarily unavailable" after 3 retries with exponential backoff)
- [ ] **AC-SYS-6:** Dynatrace dashboard shows real-time SAML auth metrics

---

## 4. Technical Constraints

### 4.1 Platform Requirements

| Constraint | Detail |
|------------|--------|
| Browsers | Chrome 120+, Firefox 120+, Safari 17+, Edge 120+ |
| Node.js | 20 LTS |
| Framework | Angular 17+ |
| Identity Provider | Azure AD B2C (custom policies) |
| Protocol | SAML 2.0 (Web Browser SSO Profile, SP-initiated, HTTP-POST binding) |

### 4.2 Infrastructure

| Component | Specification |
|-----------|--------------|
| Hosting | Azure App Service (Linux, P2v3) |
| Regions | East US (primary), West Europe (DR) |
| Database | Cosmos DB (session metadata, non-critical) |
| Cache | Azure Cache for Redis (Premium, 6GB) |
| CDN | Azure Front Door |
| Key Vault | Azure Key Vault (Premium, with HSM) |

### 4.3 Security & Compliance

- [ ] SAML assertions signed with SHA-256 (RSA 2048-bit minimum)
- [ ] SAML responses encrypted at transport layer (TLS 1.2+)
- [ ] All SAML endpoints enforce HTTPS (redirect HTTP → HTTPS)
- [ ] Session cookies: `Secure`, `HttpOnly`, `SameSite=Strict`, `Path=/`
- [ ] Token lifetimes: Access 15min, Refresh 24h, B2C IdP Session 8h
- [ ] InResponseTo validation enabled (prevents replay attacks)
- [ ] AudienceRestriction validated against configured SP entity ID
- [ ] NotBefore/NotOnOrAfter conditions enforced with 5-min clock skew tolerance
- [ ] Nonce stored in Redis with TTL matching request ID expiration
- [ ] SAML logout requests signed and validated

### 4.4 Constraints

- Must use existing Azure AD B2C tenant (tenant: `contoso.onmicrosoft.com`)
- Must not introduce new identity providers without security review
- SAML flow must coexist with existing OIDC flow
- Cannot break existing iframe-based auth infrastructure
- Custom policies must pass B2C policy validation before deployment

---

## 5. Dependencies

### 5.1 Upstream Dependencies

| Dependency | Provider | SLA/SLO | Impact if Unavailable |
|-----------|----------|---------|----------------------|
| Azure AD B2C | Microsoft | 99.99% | Users cannot authenticate |
| Azure Key Vault | Microsoft | 99.99% | Cannot retrieve SAML signing certificates |
| Azure Redis | Microsoft | 99.95% | Session creation fails, auth unavailable |

### 5.2 Downstream Consumers

| Consumer | Team | Impact |
|----------|------|--------|
| Angular Web App | Frontend | Primary consumer; uses session cookie for API calls |
| Mobile App (React Native) | Mobile | Secondary; shares session validation logic |
| Gateway API | Platform | Validates session on each API request |

### 5.3 Blockers

- [ ] B2C tenant SKU upgrade to Premium P1 — B2C Admin, ETA 2026-07-05

---

## 6. Non-Functional Requirements

### 6.1 Performance

| Metric | Target | Measurement |
|--------|--------|------------|
| SAML AuthnRequest generation | < 50ms P95 | App Insights |
| B2C redirect latency | < 500ms P95 | Dynatrace |
| SAML assertion validation | < 100ms P95 | App Insights |
| Session creation (Redis write) | < 10ms P95 | App Insights |
| Full login flow (click to signed-in) | < 3s P95 | Dynatrace RUM |
| Concurrent SAML auth requests | 200/second | Load test |

### 6.2 Reliability

- **Availability:** 99.95% (excluding B2C downtime)
- **RTO:** 15 minutes (App Service auto-heal + traffic manager failover)
- **RPO:** 0 (stateless auth; sessions in Redis with geo-replication)
- **Circuit breaker:** After 5 consecutive B2C failures in 30s window, serve stale session (if valid) or error page

### 6.3 Observability

- [ ] Dynatrace custom device for SAML auth pipeline
- [ ] Metrics: auth_saml_login_total, auth_saml_login_errors, auth_saml_validation_duration_ms
- [ ] Application Insights correlation: parent operation ID flows from Angular → Express → B2C redirect
- [ ] Structured logging: correlationId, userId, samlInResponseTo, samlIssuer on every log line
- [ ] Alert: SAML login error rate > 1% for 5 minutes → PagerDuty
- [ ] Dashboard: Auth Health (success rate, P50/P95/P99 latency, active sessions)

### 6.4 Capacity

- Peak auth requests: 200/second (enterprise business hours spike)
- Sustained auth requests: 20/second
- Redis connection pool: 100 connections per App Service instance
- Max active sessions: 100,000
- SAML metadata cache: refresh every 24h

---

## 7. SAML Flow Sequence

```
Angular SPA           Express/Passport         Azure AD B2C           Redis
    │                      │                       │                    │
    │  1. Click Sign In    │                       │                    │
    │─────────────────────▶│                       │                    │
    │                      │                       │                    │
    │                      │  2. Generate          │                    │
    │                      │     AuthnRequest      │                    │
    │                      │     + RelayState      │                    │
    │                      │──────────────────────▶│                    │
    │                      │                       │                    │
    │                      │  3. Redirect to       │                    │
    │                      │     B2C login page    │                    │
    │�─────────────────────│                       │                    │
    │  (in iframe)         │                       │                    │
    │                      │                       │                    │
    │  4. User enters      │                       │                    │
    │     credentials      │                       │                    │
    │──────────────────────────────────────────────▶│                    │
    │                      │                       │                    │
    │                      │  5. POST SAML         │                    │
    │                      │     Response          │                    │
    │                      │◀──────────────────────│                    │
    │                      │                       │                    │
    │                      │  6. Validate:         │                    │
    │                      │     - Signature       │                    │
    │                      │     - Audience        │                    │
    │                      │     - Conditions      │                    │
    │                      │     - InResponseTo    │                    │
    │                      │                       │                    │
    │                      │  7. Create session    │                    │
    │                      │──────────────────────────────────────────▶│
    │                      │                       │                    │
    │                      │  8. Set cookie        │                    │
    │                      │     + postMessage     │                    │
    │◀─────────────────────│                       │                    │
    │                      │                       │                    │
    │  9. SPA receives     │                       │                    │
    │     auth result      │                       │                    │
    │     via postMessage  │                       │                    │
```

---

## 8. Risks & Mitigations

| Risk | Probability | Impact | Mitigation |
|------|------------|--------|-----------|
| B2C custom policy deployment failure | Medium | High | Pre-validate with B2C policy engine; blue-green policy swap |
| SAML certificate expiry | Low | Critical | 30/14/7-day alerts; automated rotation via Key Vault |
| Token replay attack | Low | High | InResponseTo validation with Redis-backed nonce store |
| Iframe blocked by browser X-Frame-Options | Low | Medium | Configure B2C custom policy to emit appropriate framing headers |
| Passport.js vulnerability | Low | High | Automated dependency scanning (Snyk/Dependabot); pin versions |
| Redis connection exhaustion | Medium | Medium | Connection pooling; circuit breaker; health check-based failover |
| Session fixation | Low | High | Regenerate session ID on login; bind session to IP/user-agent fingerprint |
| B2C regional outage | Low | High | B2C is globally resilient; app-level failover to backup region via Front Door |

---

## 9. Open Questions

- [ ] Q1: What is the maximum allowed SAML assertion size from the enterprise IdP? (Needed for Redis storage sizing) — Enterprise Solutions Architect, due 2026-07-05
- [ ] Q2: Do enterprise customers require encrypted SAML assertions (not just transport encryption)? — Security Team, due 2026-07-05
- [ ] Q3: What is the B2C tenant SKU? P1 required for custom policies — B2C Admin, due 2026-07-03

---

## 10. References

- [Azure AD B2C SAML Protocol Documentation](https://learn.microsoft.com/en-us/azure/active-directory-b2c/saml-service-provider)
- [Passport-SAML Documentation](https://github.com/node-saml/passport-saml)
- [OWASP SAML Security Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/SAML_Security_Cheat_Sheet.html)
- [SAML 2.0 Technical Overview (OASIS)](http://docs.oasis-open.org/security/saml/Post2.0/sstc-saml-tech-overview-2.0.html)
- [Architecture Document](../../docs/architecture.md)
- [SAML Integration Guide](../../docs/saml-integration-guide.md)

---

## Revision History

| Date | Author | Changes |
|------|--------|---------|
| 2026-07-01 | Auth Platform Team | Initial draft |