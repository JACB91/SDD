# =============================================================================
# SDD Framework — Main Terraform Configuration
# =============================================================================

terraform {
  required_version = ">= 1.5.0"

  required_providers {
    azurerm = {
      source  = "hashicorp/azurerm"
      version = "~> 3.0"
    }
    azuread = {
      source  = "hashicorp/azuread"
      version = "~> 2.0"
    }
  }

  backend "azurerm" {
    resource_group_name  = "sdd-tfstate-rg"
    storage_account_name = "sddtfstate${var.environment}"
    container_name       = "tfstate"
    key                  = "sdd.terraform.tfstate"
  }
}

provider "azurerm" {
  features {
    key_vault {
      purge_soft_delete_on_destroy = false
      recover_soft_deleted_key_vaults = true
    }
    resource_group {
      prevent_deletion_if_contains_resources = var.environment == "prod"
    }
  }
}

provider "azuread" {}

# -----------------------------------------------------------------------------
# Resource Group
# -----------------------------------------------------------------------------
resource "azurerm_resource_group" "sdd" {
  name     = "sdd-rg-${var.environment}"
  location = var.location

  tags = {
    Environment = var.environment
    Project     = "SDD"
    ManagedBy   = "Terraform"
  }
}

# -----------------------------------------------------------------------------
# Key Vault for Secrets
# -----------------------------------------------------------------------------
resource "azurerm_key_vault" "sdd" {
  name                = "sdd-kv-${var.environment}${random_string.suffix.result}"
  location            = azurerm_resource_group.sdd.location
  resource_group_name = azurerm_resource_group.sdd.name
  tenant_id           = data.azurerm_client_config.current.tenant_id
  sku_name            = "standard"

  tags = azurerm_resource_group.sdd.tags
}

resource "random_string" "suffix" {
  length  = 4
  special = false
  upper   = false
}

data "azurerm_client_config" "current" {}

# -----------------------------------------------------------------------------
# B2C Module
# -----------------------------------------------------------------------------
module "b2c" {
  source = "./modules/b2c"

  b2c_tenant_name     = var.b2c_tenant_name
  b2c_tenant_id       = var.b2c_tenant_id
  environment          = var.environment
  saml_signing_certificate = var.saml_signing_certificate
  saml_signing_key     = var.saml_signing_key

  depends_on = [azurerm_resource_group.sdd]
}

# -----------------------------------------------------------------------------
# App Service Module
# -----------------------------------------------------------------------------
module "app_service" {
  source = "./modules/app-service"

  environment          = var.environment
  location             = var.location
  resource_group_name  = azurerm_resource_group.sdd.name

  app_service_plan_sku = var.app_service_plan_sku
  b2c_tenant_name      = var.b2c_tenant_name
  b2c_policy_name      = var.b2c_policy_name
  b2c_client_id        = module.b2c.spa_client_id
  b2c_api_client_id    = module.b2c.api_client_id

  key_vault_id         = azurerm_key_vault.sdd.id

  depends_on = [azurerm_resource_group.sdd, module.b2c]
}
