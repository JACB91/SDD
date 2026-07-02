# SDD — Spec-Driven Development Framework

> **Agnostic, production-grade framework for Azure AD B2C + SAML 2.0 integration across Angular, .NET Framework 4.7-4.8, Node.js/NestJS, with Dynatrace observability and Terraform IaC.**

## Philosophy

- **Spec First**: Every feature starts with a speckit-compatible spec → plan → tasks workflow
- **Skills, Not Docs**: IDE-agnostic skill files that work in VS Code, GitHub Copilot, and Claude
- **Non-Negotiables**: Linting, formatting, testing, logging (Dynatrace) on every commit
- **Infrastructure as Code**: Terraform modules for all Azure resources with environment isolation

## Quick Start

```bash
git clone https://github.com/JACB91/SDD.git
cd SDD

# Explore the structure:
#   specs/        - Feature specs and templates
#   skills/       - IDE skill files (VS Code, Copilot, Claude)
#   src/          - Reference implementations
#   infrastructure/ - Terraform + Dynatrace
#   config/       - Linters, devcontainer, formatting
```

## Tech Stack

| Layer | Technology |
|-------|-----------|
| Identity | Azure AD B2C with SAML 2.0 Custom Policies |
| Auth Middleware | Passport.js (Node) / OWIN Katana (.NET) |
| Frontend | Angular 15+ with iframe-based auth |
| Backend | NestJS (Node) / .NET Framework 4.7-4.8 |
| Observability | Dynatrace (OpenTelemetry + OneAgent) |
| IaC | Terraform (AzureRM provider) |
| Linting | ESLint, Prettier, Stylelint, EditorConfig, SonarLint |

## Project Structure

```
SDD/
├── specs/                  # Speckit-based feature specifications
│   ├── templates/          # Reusable spec/plan/task templates
│   └── examples/           # Complete example specs
├── skills/                 # IDE-agnostic skill files
│   ├── vscode/             # VS Code skills
│   ├── copilot/            # GitHub Copilot instructions
│   └── claude/             # Claude.md
├── src/                    # Reference implementations
│   ├── auth/               # AD B2C + SAML + Passport
│   ├── frontend/           # Angular auth components
│   └── backend/            # .NET + NestJS auth backends
├── infrastructure/         # Terraform + Dynatrace
├── config/                 # Linters, formatting, devcontainer
├── .github/                # CI/CD workflows
└── docs/                   # Architecture and guides
```

## Key Features

- **SAML 2.0 Integration**: Complete B2C custom policies (TrustFrameworkBase, Extensions, SignUpOrSignin, SAML RelyingParty)
- **Iframe Auth**: Passport middleware with postMessage token exchange, silent refresh, CORS/CSP for cross-origin
- **Multi-Stack Auth**: Angular interceptor + service, .NET OWIN middleware, NestJS guards/strategies
- **Dynatrace**: OpenTelemetry adapters for .NET, Node.js, and Angular RUM
- **Terraform**: Modules for B2C tenant, App Service, monitoring, with dev/prod environments

## Contributing

1. Write a spec using `specs/templates/spec-template.md`
2. Create a plan using `specs/templates/plan-template.md`
3. Implement with TDD
4. Ensure linters pass
5. Submit PR with spec → plan → implementation traceability

## License

MIT