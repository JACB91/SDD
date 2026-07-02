# VS Code Skill: SAML 2.0 Custom Policies for Azure AD B2C

## Overview

This skill covers the XML structure, claims mapping, relying party configuration, and certificate management for SAML 2.0 custom policies in Azure AD B2C. Use this when building, validating, or troubleshooting B2C custom policies for SAML authentication.

---

## 1. SAML Custom Policy Architecture

### Policy Inheritance Chain

```
TrustFrameworkBase.xml (Base)
    │
    └── TrustFrameworkExtensions.xml (Extensions)
            │
            └── SAML-RelyingParty.xml (Relying Party)
```

- **Base policy** defines common technical profiles, claim types, and protocols
- **Extensions policy** adds custom claim transformations and SAML-specific profiles
- **Relying Party policy** configures the SAML endpoint, claims output, and session behavior

---

## 2. Base Policy Structure (TrustFrameworkBase.xml)

### Required Namespaces

```xml
<TrustFrameworkPolicy
  xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
  xmlns:xsd="http://www.w3.org/2001/XMLSchema"
  xmlns="http://schemas.microsoft.com/online/cpim/schemas/2013/06"
  PolicySchemaVersion="0.3.0.0"
  TenantId="yourcompany.onmicrosoft.com"
  PolicyId="B2C_1A_TrustFrameworkBase"
  PublicPolicyUri="http://yourcompany.onmicrosoft.com/B2C_1A_TrustFrameworkBase">
```

### BuildingBlocks Section

```xml
<BuildingBlocks>
  <!-- Define all claim types used by your policies -->
  <ClaimsSchema>
    <!-- Standard SAML claims -->
    <ClaimType Id="email">
      <DisplayName>Email Address</DisplayName>
      <DataType>string</DataType>
      <DefaultPartnerClaimTypes>
        <Protocol Name="SAML2"
          PartnerClaimType="http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress"/>
        <Protocol Name="OpenIdConnect" PartnerClaimType="email"/>
      </DefaultPartnerClaimTypes>
    </ClaimType>

    <ClaimType Id="displayName">
      <DisplayName>Display Name</DisplayName>
      <DataType>string</DataType>
    </ClaimType>

    <ClaimType Id="givenName">
      <DisplayName>Given Name</DisplayName>
      <DataType>string</DataType>
      <DefaultPartnerClaimTypes>
        <Protocol Name="SAML2"
          PartnerClaimType="http://schemas.xmlsoap.org/ws/2005/05/identity/claims/givenname"/>
      </DefaultPartnerClaimTypes>
    </ClaimType>

    <ClaimType Id="surname">
      <DisplayName>Surname</DisplayName>
      <DataType>string</DataType>
      <DefaultPartnerClaimTypes>
        <Protocol Name="SAML2"
          PartnerClaimType="http://schemas.xmlsoap.org/ws/2005/05/identity/claims/surname"/>
      </DefaultPartnerClaimTypes>
    </ClaimType>

    <ClaimType Id="objectId">
      <DisplayName>Object Identifier</DisplayName>
      <DataType>string</DataType>
      <DefaultPartnerClaimTypes>
        <Protocol Name="SAML2"
          PartnerClaimType="http://schemas.microsoft.com/identity/claims/objectidentifier"/>
      </DefaultPartnerClaimTypes>
    </ClaimType>

    <ClaimType Id="groups">
      <DisplayName>Groups</DisplayName>
      <DataType>stringCollection</DataType>
      <DefaultPartnerClaimTypes>
        <Protocol Name="SAML2"
          PartnerClaimType="http://schemas.xmlsoap.org/claims/Group"/>
      </DefaultPartnerClaimTypes>
    </ClaimType>

    <!-- Custom claims -->
    <ClaimType Id="tenantId">
      <DisplayName>Tenant ID</DisplayName>
      <DataType>string</DataType>
    </ClaimType>

    <ClaimType Id="isAdmin">
      <DisplayName>Is Administrator</DisplayName>
      <DataType>boolean</DataType>
    </ClaimType>
  </ClaimsSchema>

  <!-- Claim transformations -->
  <ClaimsTransformations>
    <ClaimsTransformation Id="CreateIsAdminClaim" TransformationMethod="DoesClaimExist">
      <InputClaims>
        <InputClaim ClaimTypeReferenceId="groups" TransformationClaimType="inputClaim"/>
      </InputClaims>
      <InputParameters>
        <InputParameter Id="claimToFind" DataType="string" Value="GlobalAdmins"/>
      </InputParameters>
      <OutputClaims>
        <OutputClaim ClaimTypeReferenceId="isAdmin" TransformationClaimType="outputClaim"/>
      </OutputClaims>
    </ClaimsTransformation>
  </ClaimsTransformations>
</BuildingBlocks>
```

---

## 3. SAML Technical Profile Configuration

### SAML2 Assertion Issuer (in TrustFrameworkExtensions.xml)

This technical profile issues SAML assertions to the Service Provider:

```xml
<ClaimsProvider>
  <DisplayName>SAML2 Token Issuer</DisplayName>
  <TechnicalProfiles>
    <TechnicalProfile Id="Saml2AssertionIssuer">
      <DisplayName>SAML2 Token Issuer</DisplayName>
      <Protocol Name="SAML2"/>

      <Metadata>
        <!-- Service Provider Entity ID -->
        <Item Key="IssuerUri">https://api.yourcompany.com/saml/metadata</Item>

        <!-- SAML NameID format -->
        <Item Key="NameIDPolicyFormat">
          urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress
        </Item>

        <!-- Signing key reference -->
        <Item Key="SamlAssertionSigningKey">
          B2C_1A_SamlIdpCert
        </Item>

        <!-- Whether to sign the SAML assertion -->
        <Item Key="WantsSignedAssertions">true</Item>

        <!-- Whether to sign the SAML Response -->
        <Item Key="WantsSignedResponses">true</Item>

        <!-- Session lifetime in seconds (8 hours) -->
        <Item Key="SessionNotOnOrAfter">28800</Item>

        <!-- Include which claims are requested -->
        <Item Key="ResponsesSigned">true</Item>

        <!-- Clock skew tolerance -->
        <Item Key="SkewTime">300</Item>
      </Metadata>

      <CryptographicKeys>
        <!-- SAML signing certificate -->
        <Key Id="SamlAssertionSigning" StorageReferenceId="B2C_1A_SamlIdpCert"/>
        <!-- SAML response signing certificate -->
        <Key Id="SamlMessageSigning" StorageReferenceId="B2C_1A_SamlIdpCert"/>
      </CryptographicKeys>

      <InputClaims/>
      <OutputClaims/>

      <!-- SAML protocol-specific output -->
      <OutputClaimsTransformations>
        <OutputClaimsTransformation ReferenceId="AssertionSubjectClaim"/>
      </OutputClaimsTransformations>

      <UseTechnicalProfileForSessionManagement
        ReferenceId="SM-Saml-SSO"/>
    </TechnicalProfile>
  </TechnicalProfiles>
</ClaimsProvider>
```

---

## 4. SAML Session Management

### Session Provider Technical Profile

```xml
<ClaimsProvider>
  <DisplayName>Session Management</DisplayName>
  <TechnicalProfiles>
    <TechnicalProfile Id="SM-Saml-SSO">
      <DisplayName>Session Management for SAML SSO</DisplayName>
      <Protocol Name="Proprietary" Handler="Web.TPEngine.SSO.SamlSSOSessionProvider,
        Web.TPEngine, Version=1.0.0.0, Culture=neutral,
        PublicKeyToken=null"/>

      <Metadata>
        <Item Key="UseTechnicalProfileForSessionManagement">
          Saml2AssertionIssuer
        </Item>
        <Item Key="IncludeSessionIndex">true</Item>
        <Item Key="IncludeNameId">true</Item>
      </Metadata>

      <PersistedClaims>
        <PersistedClaim ClaimTypeReferenceId="objectId"/>
        <PersistedClaim ClaimTypeReferenceId="email"/>
        <PersistedClaim ClaimTypeReferenceId="displayName"/>
        <PersistedClaim ClaimTypeReferenceId="givenName"/>
        <PersistedClaim ClaimTypeReferenceId="surname"/>
        <PersistedClaim ClaimTypeReferenceId="groups"/>
        <PersistedClaim ClaimTypeReferenceId="tenantId"/>
      </PersistedClaims>
    </TechnicalProfile>
  </TechnicalProfiles>
</ClaimsProvider>
```

---

## 5. Relying Party Configuration (SAML-RelyingParty.xml)

### Complete Relying Party File

```xml
<TrustFrameworkPolicy
  xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
  xmlns:xsd="http://www.w3.org/2001/XMLSchema"
  xmlns="http://schemas.microsoft.com/online/cpim/schemas/2013/06"
  PolicySchemaVersion="0.3.0.0"
  TenantId="yourcompany.onmicrosoft.com"
  PolicyId="B2C_1A_SAML_RelyingParty"
  PublicPolicyUri="http://yourcompany.onmicrosoft.com/B2C_1A_SAML_RelyingParty"
  TenantObjectId="00000000-0000-0000-0000-000000000000">

  <BasePolicy>
    <TenantId>yourcompany.onmicrosoft.com</TenantId>
    <PolicyId>B2C_1A_TrustFrameworkExtensions</PolicyId>
  </BasePolicy>

  <RelyingParty>
    <DefaultUserJourney ReferenceId="SignUpOrSignIn"/>

    <UserJourneyBehaviors>
      <!-- Single sign-on behavior -->
      <SingleSignOn>
        <Scope>Tenant</Scope>
        <KeepAliveInDays>1</KeepAliveInDays>
      </SingleSignOn>

      <!-- Session behavior -->
      <SessionExpiryType>Absolute</SessionExpiryType>
      <SessionExpiryInSeconds>28800</SessionExpiryInSeconds>

      <!-- Script execution (for custom UI) -->
      <ScriptExecution>Allow</ScriptExecution>
    </UserJourneyBehaviors>

    <TechnicalProfile Id="PolicyProfile">
      <DisplayName>Policy Profile for SAML</DisplayName>
      <Protocol Name="SAML2"/>

      <Metadata>
        <!-- Service Provider entity ID (must match Passport.js issuer) -->
        <Item Key="IssuerUri">https://api.yourcompany.com/saml/metadata</Item>

        <!-- ACS URL where SAML response is sent -->
        <Item Key="AssertionConsumerServiceUrl">
          https://api.yourcompany.com/auth/saml/callback
        </Item>

        <!-- NameID Format -->
        <Item Key="NameIDPolicyFormat">
          urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress
        </Item>

        <!-- Enable single logout -->
        <Item Key="SingleLogoutEnabled">true</Item>

        <!-- SLO service URL -->
        <Item Key="SingleLogoutServiceUrl">
          https://api.yourcompany.com/auth/saml/logout/callback
        </Item>

        <!-- Binding: HTTP-POST -->
        <Item Key="SamlResponseSignatureBinding">HTTP-POST</Item>

        <!-- Include authentication context -->
        <Item Key="IncludeAuthnContextClassReferences">true</Item>
        <Item Key="AuthnContextClassReferences">
          urn:oasis:names:tc:SAML:2.0:ac:classes:PasswordProtectedTransport
        </Item>

        <!-- Custom UI content definition -->
        <Item Key="ContentDefinitionReferenceId">
          api.selfasserted
        </Item>

        <!-- Metadata endpoint -->
        <Item Key="IdpInitiatedProfileEnabled">false</Item>
        <Item Key="MetadataEndpoint">
          https://yourcompany.b2clogin.com/yourcompany.onmicrosoft.com/
          B2C_1A_SAML_RelyingParty/samlp/metadata
        </Item>
      </Metadata>

      <OutputClaims>
        <!-- Claims included in SAML assertion -->
        <OutputClaim ClaimTypeReferenceId="objectId"
          PartnerClaimType="http://schemas.microsoft.com/identity/claims/objectidentifier"/>
        <OutputClaim ClaimTypeReferenceId="email"
          PartnerClaimType="http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress"/>
        <OutputClaim ClaimTypeReferenceId="displayName"
          PartnerClaimType="http://schemas.microsoft.com/identity/claims/displayname"/>
        <OutputClaim ClaimTypeReferenceId="givenName"
          PartnerClaimType="http://schemas.xmlsoap.org/ws/2005/05/identity/claims/givenname"/>
        <OutputClaim ClaimTypeReferenceId="surname"
          PartnerClaimType="http://schemas.xmlsoap.org/ws/2005/05/identity/claims/surname"/>
        <OutputClaim ClaimTypeReferenceId="groups"
          PartnerClaimType="http://schemas.xmlsoap.org/claims/Group"/>
        <OutputClaim ClaimTypeReferenceId="tenantId"
          PartnerClaimType="http://schemas.yourcompany.com/claims/tenantid"/>
        <OutputClaim ClaimTypeReferenceId="isAdmin"
          PartnerClaimType="http://schemas.yourcompany.com/claims/isadmin"/>
      </OutputClaims>

      <SubjectNamingInfo ClaimType="email"/>
    </TechnicalProfile>
  </RelyingParty>
</TrustFrameworkPolicy>
```

---

## 6. Certificate Management

### Creating SAML Signing Certificate

```bash
# 1. Generate a self-signed certificate (dev only; production use CA-issued)
openssl req -x509 -newkey rsa:2048 -keyout saml-signing-key.pem \
  -out saml-signing-cert.pem -days 365 -nodes \
  -subj "/CN=SAML Signing Certificate"

# 2. Convert to PFX for B2C upload
openssl pkcs12 -export -out saml-signing.pfx \
  -inkey saml-signing-key.pem -in saml-signing-cert.pem \
  -passout pass:YourStrongPassword123!

# 3. Upload to B2C as policy key
# Portal: Identity Experience Framework → Policy Keys → Add
#   Name: B2C_1A_SamlIdpCert
#   Key type: Asymmetric
#   Key usage: Sign
#   Upload .pfx file
```

### Upload Certificate via Microsoft Graph

```bash
TOKEN=*** account get-access-token --resource-type ms-graph --query accessToken -o tsv)

# Base64 encode the PFX
PFX_BASE64=$(base64 -w 0 saml-signing.pfx)

# Generate key set
curl -X POST \
  -H "Authorization: Bearer *** \
  -H "Content-Type: application/json" \
  -d '{
    "id": "B2C_1A_SamlIdpCert",
    "keys": [{
      "k": "'"*** \
      "use": "sig",
      "kty": "RSA"
    }]
  }' \
  "https://graph.microsoft.com/beta/trustFramework/keySets"
```

### Certificate Rotation

```bash
# 1. Generate new certificate (don't delete old until new is propagated)
openssl req -x509 -newkey rsa:2048 -keyout saml-signing-key-v2.pem \
  -out saml-signing-cert-v2.pem -days 365 -nodes

# 2. Upload as a second key in the same key set
# 3. Update Passport.js to trust both certificates during rotation:

# In Passport config:
cert: [
  fs.readFileSync('/certs/saml-signing-cert.pem', 'utf-8'),
  fs.readFileSync('/certs/saml-signing-cert-v2.pem', 'utf-8'),
],

# 4. Remove old key after 48 hours (all tokens with old cert have expired)
```

---

## 7. Troubleshooting Policy Validation Errors

### Common XML Validation Errors

| Error Pattern | Likely Cause | Fix |
|--------------|-------------|-----|
| `The element 'TrustFrameworkPolicy' has invalid child element` | Wrong element order | Follow schema: BuildingBlocks → ClaimsProviders → UserJourneys → RelyingParty |
| `The attribute 'ReferenceId' is required` | Missing reference on TechnicalProfile | Add ReferenceId attribute |
| `Cannot find ClaimType with id 'X'` | Claim type not defined in base policy | Define claim in ClaimsSchema |
| `Policy 'X' does not contain tenant 'Y'` | Policy references wrong tenant | Check TenantId matches your B2C tenant |
| `The key is not valid for the specified storage reference` | Policy key not uploaded | Upload key to B2C Policy Keys first |

### Validation Pre-Flight Checklist

Before uploading policies:

```bash
# 1. XML well-formedness check
xmllint --noout TrustFrameworkBase.xml
xmllint --noout TrustFrameworkExtensions.xml
xmllint --noout SAML-RelyingParty.xml

# 2. Schema validation (download schema from:
# https://raw.githubusercontent.com/Azure-Samples/active-directory-b2c-custom-policy-starterpack/master/Schema/TrustFrameworkPolicy_0.3.0.0.xsd)
xmllint --schema TrustFrameworkPolicy_0.3.0.0.xsd \
  TrustFrameworkBase.xml --noout

# 3. Check policy references
grep -r "PolicyId=" *.xml
grep -r "ReferenceId=" *.xml

# 4. Verify all claim types used are defined
grep -roh 'ClaimTypeReferenceId="[^"]*"' *.xml | sort -u > used-claims.txt
grep -roh 'ClaimType Id="[^"]*"' *.xml | sort -u > defined-claims.txt
diff used-claims.txt defined-claims.txt
```

### Debugging at Runtime

```bash
# Enable B2C diagnostic logging (Application Insights)
# 1. Navigate to B2C → Application Insights
# 2. Set "Log Level" to "Verbose"
# 3. Search for SAML-related events:

# Query in App Insights:
traces
| where message contains "SAML" or message contains "saml"
| where timestamp > ago(1h)
| project timestamp, message, customDimensions
| order by timestamp desc
```

---

## 8. SAML Metadata Endpoint

After uploading policies, verify the SAML metadata:

```bash
# B2C SAML metadata URL pattern:
METADATA_URL="https://yourcompany.b2clogin.com/yourcompany.onmicrosoft.com/B2C_1A_SAML_RelyingParty/samlp/metadata"

curl -s "$METADATA_URL" | xmllint --format -
```

Expected metadata includes:
- `EntityDescriptor` with `entityID` matching your IssuerUri
- `IDPSSODescriptor` with `KeyDescriptor` (signing certificate)
- `SingleSignOnService` endpoint (HTTP-Redirect binding)
- `SingleLogoutService` endpoint (HTTP-Redirect binding)

---

## 9. Best Practices

1. **Always validate XML before upload** — schema errors are cryptic
2. **Use consistent claim type IDs** across all policies
3. **Keep policy key names consistent** — reference them by StorageReferenceId
4. **Set reasonable session timeouts** — `SessionNotOnOrAfter` should match Passport session TTL
5. **Enable single logout** — `SingleLogoutEnabled: true` with proper SLO URL
6. **Pin SAML response binding** — HTTP-POST is most reliable with B2C
7. **Test metadata endpoint** — it's the source of truth for SP configuration
8. **Document all PartnerClaimType mappings** — SAML claims are verbose; comments help
9. **Use Key Vault references** for policy keys instead of uploading raw certs
10. **Version control your policies** — each policy file should be in git with semantic version tags