# CLAUDE.md

## Project Overview

SDD (Spec-Driven Development) is an agnostic framework for integrating Azure AD B2C with SAML 2.0 across multiple tech stacks. It provides reference implementations, Terraform infrastructure, Dynatrace adapters, and IDE skills.

## Build & Test Commands

### NestJS (Node.js Backend)
```bash
cd src/backend/nestjs
npm install
npm run build        # tsc
npm run start:dev    # nest start --watch
npm test             # jest
npm run test:e2e     # jest --config ./test/jest-e2e.json
npm run lint         # eslint
```

### Passport Middleware
```bash
cd src/auth/passport-middleware
npm install
npm run build        # tsc
npm test             # jest
```

### .NET Framework Backend
```bash
# Open in Visual Studio 2022+
# Build: Ctrl+Shift+B
# Test: Test Explorer
# Or via CLI:
msbuild src/backend/dotnet/SDD.Auth.csproj /t:Build
```

### Angular Frontend
```bash
cd src/frontend/angular
npm install
ng serve
ng test
ng lint
```

### Terraform
```bash
cd infrastructure/terraform
terraform init
terraform plan -var-file="environments/dev.tfvars"
terraform apply -var-file="environments/dev.tfvars"
terraform fmt -recursive
```

## Architecture

```
User Browser → Angular App (iframe) → Passport Middleware (NestJS/.NET)
                   ↕ (postMessage)
              B2C SAML Policy → B2C SignIn → SAML Assertion → ACS Endpoint → JWT Session
                   ↕
              Dynatrace (RUM + OpenTelemetry + OneAgent)
```

### Key Components
- **B2C Custom Policies**: TrustFrameworkBase → Extensions → SignUpOrSignin → SAML RelyingParty
- **Auth Flow**: User clicks login → iframe loads B2C authorize URL → user authenticates → SAML response to ACS → middleware validates → JWT session → postMessage to parent → Angular stores token
- **Dynatrace**: RUM in Angular, OpenTelemetry JS in Node.js, OneAgent on .NET server

## Coding Conventions (from copilot-instructions.md)

- TypeScript strict, no `any`, JSDoc on public APIs
- Functions < 40 lines, early returns
- `const` over `let`, never `var`
- kebab-case files, PascalCase classes, camelCase functions

### Security (NON-NEGOTIABLE)
- No secrets in code
- SAML validation: signature, issuer, audience, time window
- Token validation always
- CSP headers for iframe
- HTTPOnly, Secure, SameSite cookies

## Spec → Plan → Tasks Workflow

1. Write spec: `specs/templates/spec-template.md`
2. Create plan: `specs/templates/plan-template.md`
3. Break into tasks: `specs/templates/task-template.md`
4. Implement with TDD
5. Review against spec
6. Merge

### Templates location
- `specs/templates/spec-template.md`
- `specs/templates/plan-template.md`
- `specs/templates/task-template.md`

### Example
- `specs/examples/auth-flow.spec.md` — Complete SAML auth spec