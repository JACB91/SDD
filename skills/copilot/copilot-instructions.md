# GitHub Copilot Instructions — SDD Framework

## Project Context

This is a Spec-Driven Development framework for Azure AD B2C + SAML 2.0 integration across Angular, .NET Framework 4.7-4.8, and Node.js/NestJS with Dynatrace observability.

## Coding Conventions

### General
- TypeScript strict mode always — no `any` without explicit justification
- All public APIs must have JSDoc comments
- Functions < 40 lines; classes < 200 lines
- No magic numbers — use named constants
- Early returns over nested ifs
- Prefer `const` over `let`; never `var`

### Naming
- **Files**: kebab-case (`iframe-auth.middleware.ts`)
- **Classes/Interfaces**: PascalCase (`SamlStrategy`)
- **Functions/Methods**: camelCase (`validateAssertion()`)
- **Constants**: UPPER_SNAKE_CASE (`MAX_RETRY_ATTEMPTS`)
- **Private members**: prefix with underscore is NOT used; use `private` keyword

### Angular-Specific
- Standalone components preferred
- Signals for state management
- `inject()` over constructor injection
- Services provided in `root`
- OnPush change detection default

### .NET-Specific
- C# 7.3+ features (pattern matching, expression-bodied members)
- Async/await for all I/O
- Constructor DI (no service locator)
- IOptions<T> for configuration

### NestJS-Specific
- Modules organized by domain
- DTOs with class-validator decorators
- Guards for auth, interceptors for logging
- Custom decorators for repetitive patterns

### Terraform
- Module structure: `main.tf`, `variables.tf`, `outputs.tf`
- Sensitive variables marked explicitly
- State stored in Azure Storage (never local)
- Resource naming: `{project}-{env}-{resource-type}-{name}`

## Security Rules (NON-NEGOTIABLE)

1. **NO secrets in code** — use environment variables, Key Vault, or Terraform sensitive vars
2. **NO hardcoded URLs** — all endpoints from config
3. **SAML assertions MUST validate**: signature, issuer, audience, NotBefore, NotOnOrAfter
4. **Token validation always**: expiry, issuer, audience, signature
5. **CSP headers required for iframe auth**: `frame-ancestors`, `X-Frame-Options`
6. **Cookies**: SameSite=Lax minimum (None+Secure for cross-origin), HTTPOnly, Secure

## Testing Patterns

- Unit tests: AAA pattern (Arrange, Act, Assert)
- Integration tests for auth flows
- Mock external services (B2C, Dynatrace)
- Test coverage > 80%

## Logging (Dynatrace)

- Every auth operation logs: request ID, user ID (hashed), operation, outcome, duration
- Custom spans for SAML assertion processing, token refresh
- Structured logging (JSON) for Node.js; OpenTelemetry spans for .NET
- Never log secrets, tokens, or PII