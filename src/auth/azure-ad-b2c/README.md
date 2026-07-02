# Azure AD B2C Custom Policies - SDD Framework

SAML 2.0 custom policies for the SDD Framework authentication system.

## Policy Files

| File | Purpose |
|------|---------|
| `TrustFrameworkBase.xml` | Base policy: ClaimTypes, ContentDefinitions, core TechnicalProfiles |
| `TrustFrameworkExtensions.xml` | Extensions: SAML claims provider, REST API integration, UserJourney |
| `SignUpOrSignin.xml` | Relying party for combined sign-up/sign-in (OIDC + SAML) |
| `SAML-RelyingParty.xml` | SAML-specific relying party with assertion signing and attributes |

## Prerequisites

1. Azure AD B2C tenant (create at portal.azure.com)
2. B2C Identity Experience Framework enabled
3. Application registered in B2C for your SDD app
4. Policy keys uploaded to B2C

## Upload Policies via Azure Portal

1. Navigate to Azure Portal > Azure AD B2C > Identity Experience Framework
2. Click "Upload custom policy"
3. Upload in order:
   - TrustFrameworkBase.xml first
   - TrustFrameworkExtensions.xml second
   - SignUpOrSignin.xml third
   - SAML-RelyingParty.xml last
4. If upload fails, check XML validation errors in the portal

## Upload Policies via PowerShell

```powershell
# Install module
Install-Module -Name AzureADPreview

# Connect
Connect-AzureAD -TenantId "yourtenant.onmicrosoft.com"

# Upload base policy
New-AzureADMSTrustFrameworkPolicy `
  -Content (Get-Content .\TrustFrameworkBase.xml -Raw) `
  -Id "B2C_1A_TrustFrameworkBase"

# Upload extensions
New-AzureADMSTrustFrameworkPolicy `
  -Content (Get-Content .\TrustFrameworkExtensions.xml -Raw) `
  -Id "B2C_1A_TrustFrameworkExtensions"

# Upload relying party
New-AzureADMSTrustFrameworkPolicy `
  -Content (Get-Content .\SignUpOrSignin.xml -Raw) `
  -Id "B2C_1A_SignUpOrSignin"

# Upload SAML relying party
New-AzureADMSTrustFrameworkPolicy `
  -Content (Get-Content .\SAML-RelyingParty.xml -Raw) `
  -Id "B2C_1A_SAML_RelyingParty"
```

## Upload Policies via Microsoft Graph API

```bash
# Get access token first
TOKEN=$(az account get-access-token --resource-type ms-graph --query accessToken -o tsv)

# Upload base policy
curl -X PUT \
  "https://graph.microsoft.com/v1.0/trustFramework/policies/B2C_1A_TrustFrameworkBase/\$value" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/xml" \
  --data-binary "@TrustFrameworkBase.xml"

# Repeat for other policies
```

## App Registration Steps

### Create App Registration for SDD Application

1. Azure Portal > Azure AD B2C > App Registrations > New Registration
2. Name: "SDD Framework App"
3. Supported account types: "Accounts in this organizational directory only"
4. Redirect URI: Web, `https://app.sdd-framework.com/auth/callback`
5. Click Register

### Configure SAML Reply URLs

In the app registration:
1. Go to Authentication > Add a platform > Web
2. Add Reply URLs:
   - `https://app.sdd-framework.com/auth/saml/callback`
   - `https://localhost:3000/auth/saml/callback`
   - `https://app.sdd-framework.com/auth/callback`
3. Under Implicit grant and hybrid flows, enable:
   - Access tokens
   - ID tokens

### Expose an API (for bearer token validation)

1. Go to Expose an API
2. Add scope: `https://yourtenant.onmicrosoft.com/sdd-api/access_as_user`
3. Under Authorized client applications, add your client application

## Policy Keys

Before uploading policies, create these keys in B2C > Policy Keys:

| Key Name | Type | Description |
|----------|------|-------------|
| `B2C_1A_AADClientSecret` | Secret | Client secret from the B2C extensions app |
| `B2C_1A_TokenSigningKeyContainer` | RSA | Token signing key (generate) |
| `B2C_1A_TokenEncryptionKeyContainer` | RSA | Token encryption key (generate) |
| `B2C_1A_SamlResponseSigningCert` | RSA | SAML response signing certificate |
| `B2C_1A_SDDAPIAuthKey` | Secret | API key for SDD backend REST calls |

## Testing with SAML Tracer

### Chrome SAML Tracer Extension
1. Install the SAML-tracer extension from Chrome Web Store
2. Open SAML-tracer in a separate tab
3. Initiate your SAML login flow
4. In SAML-tracer, find the SAML request/response
5. Verify:
   - SAML response is signed
   - Issuer matches your B2C tenant
   - Audience matches your SP entity ID
   - Attributes contain expected claims

### Manual SAML Request Test

```bash
# Generate a test SAML AuthnRequest
curl "https://yourtenant.b2clogin.com/yourtenant.onmicrosoft.com/B2C_1A_SAML_RelyingParty/samlp/sso/login" \
  -G \
  --data-urlencode "SAMLRequest=...base64encoded..." \
  --data-urlencode "RelayState=test"
```

### SP-Initiated Flow Test

1. Access: `https://yourtenant.b2clogin.com/yourtenant.onmicrosoft.com/B2C_1A_SAML_RelyingParty/samlp/sso/login?RelayState=test`
2. Complete sign-in
3. B2C POSTs SAML response to your ACS endpoint
4. Verify response signature and attributes

### IdP-Initiated Flow Test

1. Access: `https://yourtenant.b2clogin.com/yourtenant.onmicrosoft.com/B2C_1A_SAML_RelyingParty/samlp/idp/initiated`
2. Select your service provider
3. B2C generates and POSTs assertion

## Important Notes

- Replace `yourtenant.onmicrosoft.com` with your actual B2C tenant name
- Replace all `00000000-0000-0000-0000-000000000000` GUIDs with actual values
- Replace `https://app.sdd-framework.com` with your actual application URLs
- Upload policies in order: Base -> Extensions -> Relying Parties
- SAML signing certificate must be uploaded as a Policy Key in B2C
- Service providers must trust the B2C SAML metadata endpoint