# Implementation Plan: [FEATURE NAME]

> **Status:** Draft | In Progress | Complete
> **Plan Owner:** [Your Name]
> **Created:** [YYYY-MM-DD]
> **Spec Reference:** [specs/features/feature-name.md]
> **Target Release:** [vX.Y.Z] ([YYYY-MM-DD])

---

## 1. Goal

### 1.1 Summary

[2-3 sentences describing what this plan delivers. Reference the spec's problem statement and proposed solution.]

### 1.2 Deliverables

- [ ] [Deliverable 1]
- [ ] [Deliverable 2]
- [ ] [Deliverable 3]

### 1.3 Success Criteria

- [ ] [Measurable criterion aligned with spec success metrics]
- [ ] [Measurable criterion aligned with spec success metrics]

---

## 2. Architecture

### 2.1 System Diagram

```
┌──────────────────┐     SAML AuthnRequest     ┌──────────────────┐
│                  │ ─────────────────────────▶ │                  │
│   Angular App    │                            │   Azure AD B2C   │
│   (SPA iframe)   │ ◀───────────────────────── │   (IdP)          │
│                  │     SAML Response          │                  │
└────────┬─────────┘                            └──────────────────┘
         │
         │ POST /auth/saml/callback
         ▼
┌──────────────────┐     Validate Token         ┌──────────────────┐
│                  │ ─────────────────────────▶ │                  │
│  Node.js/Express │                            │   Key Vault      │
│  + Passport.js   │ ◀───────────────────────── │   (Certificates) │
│                  │     Public Key              │                  │
└────────┬─────────┘                            └──────────────────┘
         │
         │ Session Cookie (Secure, HttpOnly, SameSite=Strict)
         ▼
┌──────────────────┐
│                  │
│  Redis Session   │
│  Store           │
│                  │
└──────────────────┘
```

### 2.2 Component Design

| Component | Responsibility | Technology |
|-----------|---------------|-----------|
| Auth Gateway | Orchestrates SAML flow | Express.js + Passport-SAML |
| Session Store | Maintains user sessions | Redis (Azure Cache) |
| Token Validator | Validates SAML assertions | xml-crypto, xmldom |
| Policy Store | B2C custom policies | Azure AD B2C |
| Certificate Manager | Signing/encryption keys | Azure Key Vault |

### 2.3 Data Flow

1. User clicks "Sign In" → Angular opens hidden iframe targeting `/auth/saml/login`
2. Express generates SAML AuthnRequest → redirects iframe to B2C
3. User authenticates at B2C (redirect within iframe)
4. B2C POSTs SAML Response to `/auth/saml/callback` (in iframe)
5. Passport-SAML validates assertion signature, audience, conditions, nonce
6. Server creates session, sets secure cookie
7. Callback page posts auth result to parent Angular window via `postMessage`
8. Angular reads token from parent window, initializes app

### 2.4 Key Design Decisions

| Decision | Rationale | Alternatives Considered |
|----------|-----------|------------------------|
| Iframe-based auth | Avoids full-page redirects; keeps SPA state | Popup window (blocked by browsers), full redirect (loses state) |
| Redis session store | Horizontally scalable, fast | JWT-only (can't revoke), in-memory (not scalable) |
| Key Vault for certs | Centralized, auditable, auto-rotation | File-based (security risk), env vars (not rotatable) |

---

## 3. Tech Stack

| Layer | Technology | Version | Purpose |
|-------|-----------|---------|---------|
| Frontend | Angular | 17+ | SPA with iframe auth |
| Backend | Node.js / Express | 20 LTS | Auth gateway |
| Auth Library | passport-saml | 4.x | SAML strategy |
| Identity | Azure AD B2C | — | IdP |
| IaC | Terraform | 1.7+ | Infrastructure provisioning |
| Monitoring | Dynatrace | — | APM, RUM, log ingestion |
| Session Store | Redis | 7.x | Distributed sessions |
| Secrets | Azure Key Vault | — | Certificate management |

---

## 4. Tasks

### 4.1 Task Breakdown

Each task links to a detailed task template. Tasks are ordered by dependency.

#### Phase 1: Foundation (Week 1)

| ID | Task | Owner | Est. | Links to |
|----|------|-------|------|----------|
| T-01 | Set up Express auth gateway project | [Name] | 2d | — |
| T-02 | Configure Azure AD B2C tenant with Terraform | [Name] | 3d | T-01 |
| T-03 | Create SAML custom policies for B2C | [Name] | 2d | T-02 |
| T-04 | Set up Azure Key Vault for certificates | [Name] | 1d | T-02 |

#### Phase 2: Core Auth (Week 2)

| ID | Task | Owner | Est. | Links to |
|----|------|-------|------|----------|
| T-05 | Implement Passport.js SAML strategy | [Name] | 2d | T-01, T-04 |
| T-06 | Implement session management with Redis | [Name] | 2d | T-05 |
| T-07 | Build iframe auth flow in Angular | [Name] | 3d | T-05 |

#### Phase 3: Observability & Polish (Week 3)

| ID | Task | Owner | Est. | Links to |
|----|------|-------|------|----------|
| T-08 | Instrument with Dynatrace custom metrics | [Name] | 2d | T-05 |
| T-09 | Add token refresh and silent renew | [Name] | 2d | T-06 |
| T-10 | Implement logout (SLO via SAML) | [Name] | 1d | T-05 |
| T-11 | Load test and performance tuning | [Name] | 2d | All |

### 4.2 Dependency Graph

```
T-01 ──► T-05 ──► T-06 ──► T-09
              │         │
              ├──► T-07 │
              │         │
T-02 ──► T-04─┘         │
   │                    │
   ├──► T-03            │
   │                    │
   └────────────────────┴──► T-08 ──► T-10 ──► T-11
```

---

## 5. Verification Plan

### 5.1 Testing Strategy

| Level | Scope | Tool | Coverage Target |
|-------|-------|------|----------------|
| Unit | Passport strategy, SAML parsing | Jest | 90% |
| Integration | End-to-end SAML flow | Supertest + mock B2C | 80% |
| E2E | Real browser auth flow | Playwright | Happy path + error paths |
| Performance | Concurrent auth load | k6 | P95 < spec targets |
| Security | SAML response tampering, replay | Custom scripts | OWASP SAML cheatsheet |

### 5.2 Verification Checklist

- [ ] **V-1:** User can sign in with valid B2C credentials
- [ ] **V-2:** Invalid credentials show appropriate error in iframe
- [ ] **V-3:** SAML response with tampered signature is rejected
- [ ] **V-4:** Expired SAML assertion is rejected
- [ ] **V-5:** Session cookie has Secure, HttpOnly, SameSite=Strict flags
- [ ] **V-6:** Token refresh works without user interaction
- [ ] **V-7:** Logout clears session server-side and redirects to B2C logout
- [ ] **V-8:** Concurrent sessions work correctly (no cross-talk)
- [ ] **V-9:** Dynatrace shows auth metrics in dashboard
- [ ] **V-10:** Terraform apply creates identical environment from scratch

### 5.3 Rollout Plan

1. **Canary:** Deploy to 5% of traffic, monitor for 2 hours
2. **Staged:** Increase to 25%, 50%, 100% with 1-hour soak between
3. **Rollback trigger:** Auth failure rate > 1% or P95 latency > 2x baseline
4. **Rollback method:** Terraform destroy auth module, deploy previous release

---

## 6. Risks & Open Items

| Risk | Mitigation | Owner |
|------|-----------|-------|
| B2C policy upload fails in pipeline | Pre-validate policies locally with B2C policy validator | [Name] |
| Iframe blocked by browser X-Frame-Options | Configure B2C to allow framing from app domain | [Name] |
| Redis connection pool exhaustion | Connection pooling settings, circuit breaker | [Name] |

---

## 7. References

- [Spec: auth-flow.spec.md](../examples/auth-flow.spec.md)
- [Architecture: docs/architecture.md](../../docs/architecture.md)
- [SAML Integration Guide: docs/saml-integration-guide.md](../../docs/saml-integration-guide.md)
