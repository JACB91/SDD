# SAML 2.0 Integration Guide — Azure AD B2C

## Overview

This guide walks through integrating SAML 2.0 authentication with Azure AD B2C using custom policies, Passport.js middleware, and an Angular frontend with iframe-based auth.

## Prerequisites

- Azure subscription with B2C tenant
- Application registered in B2C
- SSL certificate for SAML signing
- Node.js ≥ 18

## Step 1: Create B2C Tenant

```bash
az b2c tenant create   --tenant-name "contosob2c"   --country-code "US"   --location "UnitedStates"   --resource-group "sdd-rg-dev"
```

## Step 2: Register Applications

### SPA Application (Angular)
- Name: `sdd-spa`
- Redirect URIs: `http://localhost:4200`, `http://localhost:4200/auth-callback`
- Enable implicit flow: Access tokens, ID tokens

### API Application (NestJS Backend)
- Name: `sdd-api`
- Expose API scope: `https://contosob2c.onmicrosoft.com/sdd-api/access`

### SAML Relying Party (Passport Middleware)
- Reply URL (ACS): `https://api.contoso.com/auth/saml/acs`
- Entity ID: `https://api.contoso.com/auth/saml/metadata`
- Signing certificate: Upload `.pfx`

## Step 3: Upload Custom Policies

### Enable Identity Experience Framework

```bash
az rest --method POST   --uri "https://management.azure.com/subscriptions/$SUB_ID/resourceGroups/sdd-rg-dev/providers/Microsoft.AzureActiveDirectory/b2cDirectories/contosob2c/updateIdentityExperienceFramework?api-version=2021-04-01"   --body '{"properties": {"identityExperienceFramework": "Enabled"}}'
```

### Upload Policies in Order

```bash
# 1. Base policy
az rest --method POST   --uri "https://graph.microsoft.com/beta/trustframework/policies"   --body @src/auth/azure-ad-b2c/custom-policies/TrustFrameworkBase.xml   --headers "Content-Type=application/xml"

# 2. Extensions
az rest --method POST   --uri "https://graph.microsoft.com/beta/trustframework/policies"   --body @src/auth/azure-ad-b2c/custom-policies/TrustFrameworkExtensions.xml   --headers "Content-Type=application/xml"

# 3. SignUpOrSignin
az rest --method POST   --uri "https://graph.microsoft.com/beta/trustframework/policies"   --body @src/auth/azure-ad-b2c/custom-policies/SignUpOrSignin.xml   --headers "Content-Type=application/xml"

# 4. SAML RelyingParty
az rest --method POST   --uri "https://graph.microsoft.com/beta/trustframework/policies"   --body @src/auth/azure-ad-b2c/custom-policies/SAML-RelyingParty.xml   --headers "Content-Type=application/xml"
```

## Step 4: Configure Passport Middleware

### Environment Variables

```bash
B2C_TENANT_NAME=contosob2c
B2C_POLICY_NAME=B2C_1A_SAML_SignUpOrSignin
B2C_SAML_ISSUER=https://contosob2c.b2clogin.com/contosob2c.onmicrosoft.com/B2C_1A_SAML_SignUpOrSignin
SAML_ENTITY_ID=https://api.contoso.com/auth/saml/metadata
SAML_CALLBACK_URL=https://api.contoso.com/auth/saml/acs
SAML_CERT="$(cat saml-signing.cer)"
SESSION_SECRET=your-64-char-random-string
JWT_SECRET=your-64-char-random-string
```

### Verify Metadata

```bash
curl https://api.contoso.com/auth/saml/metadata
```

## Step 5: Integrate Angular Frontend

```typescript
// app.config.ts
import { IframeAuthService } from './iframe-auth.service';

export const appConfig: ApplicationConfig = {
  providers: [
    provideHttpClient(withInterceptors([authInterceptor])),
    IframeAuthService
  ]
};
```

### Test the Flow

1. Open `http://localhost:4200`
2. Click "Login" button
3. Verify B2C login page loads in iframe
4. Enter credentials
5. Verify redirect back to app with JWT token

## Step 6: Testing

### SAML Tracer

Install SAML-tracer browser extension to inspect SAML requests/responses.

### Manual Test

```bash
# Test SAML metadata
curl http://localhost:3000/auth/saml/metadata

# Test login redirect
curl -v http://localhost:3000/auth/saml/login

# Test with JWT
TOKEN=$(curl -s -X POST http://localhost:3000/auth/login ...)
curl -H "Authorization: Bearer $TOKEN" http://localhost:3000/api/protected
```

## Troubleshooting

| Error | Cause | Fix |
|-------|-------|-----|
| AADB2C90091 | Policy not found | Verify policy name in URL matches uploaded policy |
| AADB2C90205 | App doesn't have required permissions | Add API permissions in app registration |
| SAML: Invalid issuer | Entity ID mismatch | Check SAML_ENTITY_ID env var |
| CORS error in iframe | Missing CSP headers | Verify IframeAuthMiddleware configured |
| postMessage not received | Wrong targetOrigin | Set targetOrigin to exact origin |
