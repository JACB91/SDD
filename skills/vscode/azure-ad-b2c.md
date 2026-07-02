# VS Code Skill: Azure AD B2C Configuration

## Overview

This skill covers creating, configuring, and managing an Azure AD B2C tenant for SAML-based authentication. Use this when you need to set up a B2C tenant, register applications, create custom policies, or troubleshoot B2C issues.

## Prerequisites

- Azure subscription with Owner/Contributor access
- Azure CLI 2.55+ installed (`az --version`)
- VS Code extension: "Azure Account" and "Azure Resources"
- B2C tenant created (or permissions to create one)

---

## 1. Creating an Azure AD B2C Tenant

### Via Azure Portal

1. Navigate to [portal.azure.com](https://portal.azure.com)
2. Search for "Azure AD B2C" → Click "Create"
3. Fill in:
   - **Organization name:** Your company name
   - **Initial domain name:** `yourcompany.onmicrosoft.com`
   - **Country/Region:** Your primary region
   - **Subscription:** Your subscription
   - **Resource group:** Create new or select existing
4. Click "Review + create" → "Create"
5. After creation, click the notification to navigate to the tenant

### Verify Tenant Creation

```bash
az login --tenant yourcompany.onmicrosoft.com --allow-no-subscriptions
az ad signed-in-user show
```

### Link Subscription to B2C Tenant

```bash
az account set --subscription "Your Subscription Name"
az resource list --resource-type "Microsoft.AzureActiveDirectory/b2cDirectories"
```

---

## 2. Registering Applications

### Register Web API (Backend)

1. In B2C portal → "App registrations" → "New registration"
2. Configure:
   - **Name:** `MyApp-API`
   - **Supported account types:** "Accounts in any identity provider or organizational directory"
   - **Redirect URI:** `https://api.yourcompany.com/auth/saml/callback` (type: Web)
   - **Logout URL:** `https://api.yourcompany.com/auth/saml/logout`
3. Click "Register"
4. Note the **Application (client) ID**
5. Go to "Expose an API" → "Add a scope":
   - Scope name: `access_as_user`
   - Who can consent: "Admins and users"
   - Display name: "Access API as user"
   - Description: "Allows the app to access the API on behalf of the user"

### Register SPA (Frontend)

1. "App registrations" → "New registration"
2. Configure:
   - **Name:** `MyApp-SPA`
   - **Supported account types:** "Accounts in any identity provider"
   - **Redirect URI:** `https://app.yourcompany.com` (type: SPA)
3. Under "API permissions" → "Add a permission" → "My APIs" → `MyApp-API`
   - Select `access_as_user` scope
   - Click "Grant admin consent"

### Register SAML Application (for Custom Policies)

For SAML, you typically use the Identity Experience Framework (IEF) apps:

```bash
# Register Identity Experience Framework applications
# These are automatically created when you enable IEF,
# but verify they exist
az rest --method GET \
  --url "https://graph.microsoft.com/beta/applications?\$filter=displayName eq 'IdentityExperienceFramework'"
```

---

## 3. Custom Policies Setup

### Enable Identity Experience Framework

1. B2C portal → "Identity Experience Framework" (left sidebar)
2. If not visible, switch to B2C tenant and search for it
3. If framework is disabled, create the required apps:

```bash
# 1. Register IdentityExperienceFramework app
# (Use Azure Portal or Microsoft Graph API)

# 2. Register ProxyIdentityExperienceFramework app
# This is used by B2C internally for policy execution
```

### Policy Structure

Custom policies are XML files uploaded to B2C. Required files:

```
policies/
├── TrustFrameworkBase.xml     # Base policy with claim types and technical profiles
├── TrustFrameworkExtensions.xml # Extensions with custom claim transformations
├── SignUpOrSignin.xml         # User journey: sign-up/sign-in
├── SAML-RelyingParty.xml      # SAML-specific relying party
├── ProfileEdit.xml            # User journey: profile edit
└── PasswordReset.xml          # User journey: password reset
```

### Upload Custom Policies

```bash
# 1. Set B2C tenant context
az login --tenant yourcompany.onmicrosoft.com --allow-no-subscriptions

# 2. Upload policies in order (base → extensions → relying parties)
# Use Azure Portal: Identity Experience Framework → Upload custom policy
# Or use Microsoft Graph API:

# Get access token
TOKEN=$(az account get-access-token --resource-type ms-graph --query accessToken -o tsv)

# Upload base policy
curl -X PUT \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/xml" \
  -d @TrustFrameworkBase.xml \
  "https://graph.microsoft.com/beta/trustFramework/policies/B2C_1A_TrustFrameworkBase/\$value"

# Upload extensions policy
curl -X PUT \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/xml" \
  -d @TrustFrameworkExtensions.xml \
  "https://graph.microsoft.com/beta/trustFramework/policies/B2C_1A_TrustFrameworkExtensions/\$value"

# Upload SAML relying party
curl -X PUT \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/xml" \
  -d @SAML-RelyingParty.xml \
  "https://graph.microsoft.com/beta/trustFramework/policies/B2C_1A_SAML_RelyingParty/\$value"
```

---

## 4. Testing with Postman / curl

### Test SAML Login Endpoint (Service Provider Initiated)

```bash
# 1. Initiate SAML login (this should redirect to B2C)
curl -v -L -c cookies.txt \
  "https://api.yourcompany.com/auth/saml/login" \
  2>&1 | grep -i "location"

# 2. Follow the redirect manually in browser
# Open the Location URL from step 1
```

### Test with Postman

1. **Create Pre-request Script** to follow redirects:

```javascript
// Postman Pre-request Script
const samlLoginUrl = pm.environment.get("saml_login_url");

pm.sendRequest({
  url: samlLoginUrl,
  method: 'GET',
  followRedirects: false
}, (err, res) => {
  if (!err && res) {
    const location = res.headers.get('Location');
    pm.environment.set("b2c_redirect_url", location);
  }
});
```

2. **Extract SAML Response** (requires browser automation; Postman alone cannot complete SAML flow)

### Testing Approach

Due to SAML's browser-redirect nature, use:

- **Playwright/Puppeteer** for automated E2E SAML testing
- **Postman** for API endpoint verification (non-SAML endpoints)
- **curl -v** for debugging redirect chains

```bash
# Debug SAML AuthnRequest (check if correct)
curl -v "https://api.yourcompany.com/auth/saml/login" 2>&1 | \
  grep -i "location" | \
  sed 's/.*Location: //' | \
  python3 -c "
import sys, urllib.parse, base64
url = sys.stdin.read().strip()
parsed = urllib.parse.urlparse(url)
params = urllib.parse.parse_qs(parsed.query)
saml_req = params.get('SAMLRequest', [''])[0]
if saml_req:
    decoded = base64.b64decode(saml_req).decode('utf-8')
    print(decoded)
"
```

---

## 5. Common Errors and Fixes

### Error: "AADB2C90068: The provided policy ID is not valid"

**Cause:** Policy ID in the request doesn't match uploaded policy.

**Fix:**
1. Verify policy ID in `TrustFrameworkPolicy` element's `PolicyId` attribute
2. The policy reference in URL must be `B2C_1A_{PolicyId}` format
3. Check the uploaded policy list:

```bash
TOKEN=$(az account get-access-token --resource-type ms-graph --query accessToken -o tsv)
curl -H "Authorization: Bearer $TOKEN" \
  "https://graph.microsoft.com/beta/trustFramework/policies" | jq '.value[].id'
```

### Error: "AADB2C90079: Clients must send a client_secret"

**Cause:** App registration for IEF is configured incorrectly.

**Fix:**
1. In the IdentityExperienceFramework app registration
2. Go to "Certificates & secrets" → "New client secret"
3. Note: For IEF apps, the secret is typically managed internally by B2C
4. Verify the app registration type is "Web" (not "SPA" or "Native")

### Error: "Policy validation failed. XML schema validation error"

**Cause:** XML in custom policy has validation errors.

**Fix:**
1. Validate XML syntax first:

```bash
xmllint --noout TrustFrameworkBase.xml
```

2. Check against B2C schema (TrustFrameworkPolicy_0.3.0.0.xsd)
3. Common issues:
   - Missing `TrustFrameworkPolicy` namespace: `xmlns="http://schemas.microsoft.com/online/cpim/schemas/2013/06"`
   - Invalid `TechnicalProfile` references
   - Missing required elements: `DisplayName`, `Protocol`, `Metadata`
4. Use B2C policy validator:

```bash
# VS Code extension: "Azure AD B2C" provides policy validation
# Or use the portal: Identity Experience Framework → Upload → 
#   validation errors appear before upload
```

### Error: "SAML response signature validation failed"

**Cause:** Mismatch between signing certificate in policy and what SP expects.

**Fix:**
1. Export B2C policy signing key:

```bash
# Get policy keys
TOKEN=$(az account get-access-token --resource-type ms-graph --query accessToken -o tsv)
curl -H "Authorization: Bearer $TOKEN" \
  "https://graph.microsoft.com/beta/trustFramework/keySets/B2C_1A_SamlIdpCert/keys" | jq '.value[]'
```

2. Update SP configuration (Passport.js `cert` option) with current certificate
3. Ensure certificate in Key Vault matches B2C policy key

### Error: "CORS error when loading B2C login page in iframe"

**Cause:** B2C does not allow framing by default.

**Fix:** In your custom policy, add Content-Security-Policy metadata:

```xml
<Metadata>
  <Item Key="ContentSecurityPolicy">
    frame-ancestors 'self' https://your-app.example.com
  </Item>
</Metadata>
```

---

## 6. Terraform Integration

```hcl
# Example: B2C tenant data source
data "azuread_b2c_directory" "main" {
  domain_name = "yourcompany.onmicrosoft.com"
}

# Register applications
resource "azuread_application" "api" {
  display_name    = "MyApp-API-B2C"
  identifier_uris = ["https://yourcompany.onmicrosoft.com/api"]

  api {
    requested_access_token_version = 2

    oauth2_permission_scope {
      admin_consent_description  = "Allows the app to access the API"
      admin_consent_display_name = "Access API"
      id                         = uuid() # Replace with stable GUID
      type                       = "User"
      user_consent_description   = "Allows the app to access the API"
      user_consent_display_name  = "Access API"
      value                      = "access_as_user"
    }
  }
}

resource "azuread_application" "spa" {
  display_name = "MyApp-SPA-B2C"

  spa {
    redirect_uris = ["https://app.yourcompany.com"]
  }

  required_resource_access {
    resource_app_id = azuread_application.api.application_id

    resource_access {
      id   = azuread_application.api.api[0].oauth2_permission_scope[0].id
      type = "Scope"
    }
  }
}
```

---

## 7. Key Commands Reference

```bash
# Switch to B2C tenant
az login --tenant yourcompany.onmicrosoft.com --allow-no-subscriptions

# List B2C directories
az resource list --resource-type Microsoft.AzureActiveDirectory/b2cDirectories

# List app registrations
az ad app list --display-name "MyApp" --query "[].{Name:displayName, AppId:appId}"

# List custom policies (via Graph)
az rest --method GET \
  --url "https://graph.microsoft.com/beta/trustFramework/policies" \
  --resource-type ms-graph

# Delete a custom policy
az rest --method DELETE \
  --url "https://graph.microsoft.com/beta/trustFramework/policies/B2C_1A_PolicyId"

# Get B2C token for testing
az account get-access-token --resource-type ms-graph --query accessToken -o tsv
```

---

## 8. Useful VS Code Extensions

- **Azure AD B2C** — Policy editing with IntelliSense
- **Azure Account** — Sign-in and subscription management
- **Azure Resources** — Browse B2C resources in tree view
- **XML** (Red Hat) — XML validation and formatting for custom policies
- **REST Client** — Test B2C endpoints directly from VS Code

---

## 9. Best Practices

1. **Never hardcode secrets** — Use Azure Key Vault references in policy metadata
2. **Version your policies** — Store policy XML in git; tag releases
3. **Use policy inheritance** — TrustFrameworkBase → Extensions → RelyingParty
4. **Test in a non-production B2C tenant first** — B2C has no built-in staging
5. **Monitor policy deployments** — Terraform apply should validate policies
6. **Rotate policy keys regularly** — Use Key Vault for automated rotation
7. **Keep redirect URIs restricted** — Only allow production domains
8. **Enable audit logging** — B2C Entra ID audit logs for compliance