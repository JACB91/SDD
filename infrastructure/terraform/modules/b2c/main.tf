# =============================================================================
# Azure AD B2C Module
# =============================================================================

terraform {
  required_providers {
    azuread = {
      source  = "hashicorp/azuread"
      version = "~> 2.0"
    }
  }
}

# -----------------------------------------------------------------------------
# B2C Tenant Data Source
# -----------------------------------------------------------------------------
data "azuread_client_config" "current" {}

# -----------------------------------------------------------------------------
# SPA Application Registration (Angular)
# -----------------------------------------------------------------------------
resource "azuread_application" "spa" {
  display_name     = "sdd-spa-${var.environment}"
  sign_in_audience = "AzureADandPersonalMicrosoftAccount"

  web {
    redirect_uris = [
      "http://localhost:4200",
      "http://localhost:4200/auth-callback",
      var.spa_redirect_uri,
    ]
    implicit_grant {
      access_token_issuance_enabled = true
      id_token_issuance_enabled     = true
    }
  }

  required_resource_access {
    resource_app_id = "00000003-0000-0000-c000-000000000000" # Microsoft Graph

    resource_access {
      id   = "e1fe6dd8-ba31-4d61-89e7-88639da4683d" # User.Read
      type = "Scope"
    }
  }
}

resource "azuread_service_principal" "spa" {
  client_id = azuread_application.spa.client_id
}

# -----------------------------------------------------------------------------
# API Application Registration (NestJS Backend)
# -----------------------------------------------------------------------------
resource "azuread_application" "api" {
  display_name     = "sdd-api-${var.environment}"
  sign_in_audience = "AzureADMultipleOrgs"

  identifier_uris = ["api://sdd-api-${var.environment}"]

  api {
    oauth2_permission_scope {
      admin_consent_description  = "Access the SDD API"
      admin_consent_display_name = "Access SDD API"
      id                         = "a1b2c3d4-e5f6-7890-abcd-ef1234567890"
      type                       = "User"
      user_consent_description   = "Access the SDD API"
      user_consent_display_name  = "Access SDD API"
      value                      = "access_as_user"
    }
  }
}

resource "azuread_service_principal" "api" {
  client_id = azuread_application.api.client_id
}

# -----------------------------------------------------------------------------
# SAML Keys for B2C
# -----------------------------------------------------------------------------
resource "azuread_application_certificate" "saml_signing" {
  application_id = azuread_application.api.id
  type           = "AsymmetricX509Cert"
  value          = var.saml_signing_certificate
  end_date       = timeadd("${formatdate("YYYY-MM-DD", timestamp())}T00:00:00Z", "87600h") # 10 years
}

# -----------------------------------------------------------------------------
# Policy Upload via Graph API
# -----------------------------------------------------------------------------
resource "null_resource" "upload_custom_policies" {
  triggers = {
    policy_hash = sha256(join(",", [
      filesha256("${path.module}/../../../src/auth/azure-ad-b2c/custom-policies/TrustFrameworkBase.xml"),
      filesha256("${path.module}/../../../src/auth/azure-ad-b2c/custom-policies/TrustFrameworkExtensions.xml"),
      filesha256("${path.module}/../../../src/auth/azure-ad-b2c/custom-policies/SignUpOrSignin.xml"),
      filesha256("${path.module}/../../../src/auth/azure-ad-b2c/custom-policies/SAML-RelyingParty.xml"),
    ]))
  }

  provisioner "local-exec" {
    command = <<-EOT
      POLICIES=(
        "TrustFrameworkBase.xml"
        "TrustFrameworkExtensions.xml"
        "SignUpOrSignin.xml"
        "SAML-RelyingParty.xml"
      )
      for policy in "$${POLICIES[@]}"; do
        az rest --method POST           --uri "https://graph.microsoft.com/beta/trustframework/policies"           --headers "Content-Type=application/xml"           --body "@../../../src/auth/azure-ad-b2c/custom-policies/$$policy"
      done
    EOT
    interpreter = ["bash", "-c"]
  }
}
