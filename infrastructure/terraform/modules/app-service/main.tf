# =============================================================================
# Azure App Service Module
# =============================================================================

# -----------------------------------------------------------------------------
# App Service Plan
# -----------------------------------------------------------------------------
resource "azurerm_service_plan" "main" {
  name                = "sdd-asp-${var.environment}"
  location            = var.location
  resource_group_name = var.resource_group_name
  os_type             = "Linux"
  sku_name            = var.app_service_plan_sku

  tags = {
    Environment = var.environment
    Project     = "SDD"
  }
}

# -----------------------------------------------------------------------------
# NestJS API App Service (Linux)
# -----------------------------------------------------------------------------
resource "azurerm_linux_web_app" "api" {
  name                = "sdd-api-${var.environment}"
  location            = var.location
  resource_group_name = var.resource_group_name
  service_plan_id     = azurerm_service_plan.main.id

  site_config {
    always_on        = var.environment == "prod"
    http2_enabled    = true

    application_stack {
      node_version = "18-lts"
    }

    cors {
      allowed_origins = [
        "http://localhost:4200",
        "https://app.${var.environment}.contoso.com",
      ]
      support_credentials = true
    }
  }

  app_settings = {
    # B2C Configuration
    "B2C_TENANT_NAME"       = var.b2c_tenant_name
    "B2C_POLICY_NAME"       = var.b2c_policy_name
    "B2C_CLIENT_ID"         = var.b2c_client_id

    # SAML Configuration
    "SAML_ENTITY_ID"        = "https://sdd-api-${var.environment}.azurewebsites.net/auth/saml/metadata"
    "SAML_CALLBACK_URL"     = "https://sdd-api-${var.environment}.azurewebsites.net/auth/saml/acs"

    # Dynatrace
    "DT_TENANT_URL"         = "@Microsoft.KeyVault(SecretUri=${var.key_vault_id}/secrets/dynatrace-tenant-url)"
    "DT_API_TOKEN"          = "@Microsoft.KeyVault(SecretUri=${var.key_vault_id}/secrets/dynatrace-api-token)"

    # General
    "NODE_ENV"              = var.environment
    "WEBSITE_NODE_DEFAULT_VERSION" = "~18"
    "SCM_DO_BUILD_DURING_DEPLOYMENT" = "true"
  }

  auth_settings_v2 {
    auth_settings {
      enabled = false
    }
    login {}
  }

  identity {
    type = "SystemAssigned"
  }

  tags = {
    Environment = var.environment
    Project     = "SDD"
    Service     = "api"
  }
}

# -----------------------------------------------------------------------------
# Application Insights
# -----------------------------------------------------------------------------
resource "azurerm_application_insights" "main" {
  name                = "sdd-appinsights-${var.environment}"
  location            = var.location
  resource_group_name = var.resource_group_name
  application_type    = "web"
  retention_in_days   = var.environment == "prod" ? 90 : 30

  tags = {
    Environment = var.environment
    Project     = "SDD"
  }
}

# -----------------------------------------------------------------------------
# Key Vault Access Policy for App Service
# -----------------------------------------------------------------------------
resource "azurerm_key_vault_access_policy" "app_service" {
  key_vault_id = var.key_vault_id
  tenant_id    = azurerm_linux_web_app.api.identity[0].tenant_id
  object_id    = azurerm_linux_web_app.api.identity[0].principal_id

  secret_permissions = [
    "Get",
    "List",
  ]
}
