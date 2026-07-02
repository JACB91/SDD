# SDD — Spec-Driven Development Framework

## Plan Maestro de Implementación

**Objetivo:** Crear un framework agnóstico de Spec-Driven Development que centralice buenas prácticas, skills, código de referencia e infraestructura para proyectos Azure (AD B2C, SAML 2.0), con soporte multi-tech-stack (Angular, .NET 4.7-4.8, Node.js/NestJS), logging Dynatrace, y Terraform.

**Repositorio:** https://github.com/JACB91/SDD

---

## Fase 1: Fundación del Repositorio
- [x] Configurar git user/email
- [ ] Crear estructura de directorios
- [ ] README.md, LICENSE (MIT), .gitignore, .editorconfig
- [ ] GitHub CI workflows (lint, validate)
- [ ] ISSUE_TEMPLATE

## Fase 2: Specs y Plantillas (Speckit-based)
- [ ] spec-template.md
- [ ] plan-template.md
- [ ] task-template.md
- [ ] Ejemplo: auth-flow.spec.md

## Fase 3: Skills IDE-Agnósticas
- [ ] VS Code: azure-ad-b2c, saml-custom-policies, passport-middleware, terraform
- [ ] GitHub Copilot: copilot-instructions.md
- [ ] Claude: claude.md

## Fase 4: Código de Referencia — Auth (Azure AD B2C + SAML)
- [ ] Custom policies XML (TrustFrameworkBase, Extensions, SignUpOrSignin, SAML RelyingParty)
- [ ] Passport.js middleware (TypeScript): SAML strategy, Azure AD strategy, iframe-auth, token adapter

## Fase 5: Código de Referencia — Frontend y Backend
- [ ] Angular: auth-interceptor, iframe-auth.service, silent-refresh
- [ ] .NET Framework 4.7-4.8: SAML middleware, claims transformation
- [ ] NestJS: auth module, SAML guard, Azure AD strategy

## Fase 6: Infraestructura como Código
- [ ] Terraform: módulos B2C, App Service, variables, outputs, environments
- [ ] Dynatrace: adapters (C#, Node, Angular) + Terraform config

## Fase 7: Linters y Configuración
- [ ] ESLint, Prettier, Stylelint, EditorConfig, SonarLint
- [ ] Devcontainer (VS Code)

## Fase 8: Documentación
- [ ] architecture.md
- [ ] getting-started.md
- [ ] saml-integration-guide.md
- [ ] dynatrace-setup.md
