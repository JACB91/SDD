# VS Code Skill: Terraform for Azure B2C Infrastructure

## Overview

This skill covers deploying Azure AD B2C infrastructure using Terraform, including the `azurerm` provider setup, state management, module structure, custom policy deployment, and the full apply workflow. Use this when provisioning, updating, or destroying Azure B2C infrastructure as code.

---

## 1. Project Setup

### Directory Structure

```
terraform/
├── main.tf                    # Root module: provider config, resource group
├── variables.tf               # Input variable declarations
├── outputs.tf                 # Output values for CI/CD
├── terraform.tfvars           # Variable values (gitignored for secrets)
├── terraform.tfvars.example   # Example values (committed)
├── backend.tf                 # Remote state configuration
├── versions.tf                # Provider version constraints
├── modules/
│   ├── b2c/
│   │   ├── main.tf            # B2C tenant configuration
│   │   ├── variables.tf
│   │   ├── outputs.tf
│   │   └── policies/          # Custom policy XML files
│   │       ├── TrustFrameworkBase.xml
│   │       ├── TrustFrameworkExtensions.xml
│   │       └── SAML-RelyingParty.xml
│   ├── app_service/
│   │   ├── main.tf            # App Service + plan
│   │   ├── variables.tf
│   │   └── outputs.tf
│   ├── redis/
│   │   ├── main.tf            # Azure Cache for Redis
│   │   ├── variables.tf
│   │   └── outputs.tf
│   ├── key_vault/
│   │   ├── main.tf            # Key Vault + secrets + access policies
│   │   ├── variables.tf
│   │   └── outputs.tf
│   └── dynatrace/
│       ├── main.tf            # Dynatrace integration
│       ├── variables.tf
│       └── outputs.tf
```

---

## 2. Provider Configuration

### versions.tf

```hcl
terraform {
  required_version = ">= 1.7.0"

  required_providers {
    azurerm = {
      source  = "hashicorp/azurerm"
      version = "~> 4.0"
    }
    azuread = {
      source  = "hashicorp/azuread"
      version = "~> 3.0"
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.6"
    }
  }

  # Remote state backend (use Azure Storage for team collaboration)
  backend "azurerm" {
    resource_group_name  = "rg-terraform-state"
    storage_account_name = "tfstatesddprod"
    container_name       = "tfstate"
    key                  = "sdd/production.terraform.tfstate"
  }
}
```

### main.tf (Root)

```hcl
provider "azurerm" {
  features {}

  # Optional: default tags applied to all resources
  default_tags = {
    Environment = var.environment
    Project     = "SDD"
    ManagedBy   = "Terraform"
    Team        = "Platform"
  }
}

provider "azuread" {
  tenant_id = var.azure_ad_tenant_id
}

# Resource Group
resource "azurerm_resource_group" "main" {
  name     = "rg-sdd-${var.environment}"
  location = var.location
}
```

### variables.tf

```hcl
variable "environment" {
  description = "Environment name (dev, staging, prod)"
  type        = string
  validation {
    condition     = contains(["dev", "staging", "prod"], var.environment)
    error_message = "Environment must be dev, staging, or prod."
  }
}

variable "location" {
  description = "Azure region for resource deployment"
  type        = string
  default     = "eastus"
}

variable "azure_ad_tenant_id" {
  description = "Tenant ID for Azure AD / B2C"
  type        = string
  sensitive   = true
}

variable "b2c_tenant_domain" {
  description = "B2C tenant domain name (e.g., yourcompany.onmicrosoft.com)"
  type        = string
}

variable "app_service_sku" {
  description = "App Service Plan SKU"
  type        = string
  default     = "P2v3"
}

variable "redis_sku" {
  description = "Redis cache SKU"
  type        = string
  default     = "Premium"
}

variable "redis_capacity" {
  description = "Redis cache capacity (GB)"
  type        = number
  default     = 6
}

variable "saml_certificate_path" {
  description = "Path to SAML signing certificate PFX file"
  type        = string
  sensitive   = true
}

variable "saml_certificate_password" {
  description = "Password for SAML signing certificate PFX"
  type        = string
  sensitive   = true
}

variable "session_secret" {
  description = "Secret key for Express session signing"
  type        = string
  sensitive   = true
}

variable "dynatrace_environment_id" {
  description = "Dynatrace environment/tenant ID"
  type        = string
}

variable "dynatrace_api_token" {
  description = "Dynatrace API token for OneAgent deployment"
  type        = string
  sensitive   = true
}
```

---

## 3. Module: B2C Tenant Configuration

### modules/b2c/variables.tf

```hcl
variable "tenant_domain" {
  description = "B2C tenant domain"
  type        = string
}

variable "resource_group_name" {
  description = "Resource group for associated resources"
  type        = string
}

variable "location" {
  description = "Azure region"
  type        = string
}

variable "saml_certificate_path" {
  description = "Path to SAML signing certificate"
  type        = string
  sensitive   = true
}

variable "saml_certificate_password" {
  description = "Certificate password"
  type        = string
  sensitive   = true
}
```

### modules/b2c/main.tf

```hcl
# B2C Directory (note: can only be created via portal/CLI,
# Terraform references existing directories via data source)
data "azuread_b2c_directory" "main" {
  domain_name = var.tenant_domain
}

# API Application Registration
resource "azuread_application" "api" {
  display_name    = "SDD-API-${var.resource_group_name}"
  identifier_uris = ["https://${var.tenant_domain}/sdd-api"]

  api {
    requested_access_token_version = 2

    oauth2_permission_scope {
      admin_consent_description  = "Allows the application to access the SDD API on behalf of the signed-in user."
      admin_consent_display_name = "Access SDD API"
      id                         = "00000000-0000-0000-0000-000000000001"
      type                       = "User"
      user_consent_description   = "Allows the application to access the SDD API."
      user_consent_display_name  = "Access SDD API"
      value                      = "access_as_user"
    }
  }

  web {
    redirect_uris = [
      "https://api.${var.resource_group_name}.azurewebsites.net/auth/saml/callback",
    ]
    logout_url = "https://api.${var.resource_group_name}.azurewebsites.net/auth/saml/logout"
    implicit_grant {
      id_token_issuance_enabled = true
    }
  }
}

# SPA Application Registration
resource "azuread_application" "spa" {
  display_name = "SDD-SPA-${var.resource_group_name}"

  spa {
    redirect_uris = [
      "https://app.${var.resource_group_name}.azurewebsites.net",
      "http://localhost:4200",
    ]
  }

  required_resource_access {
    resource_app_id = azuread_application.api.application_id

    resource_access {
      id   = azuread_application.api.api[0].oauth2_permission_scope[0].id
      type = "Scope"
    }
  }
}

# Service Principal for API
resource "azuread_service_principal" "api" {
  client_id = azuread_application.api.application_id
}

# Service Principal for SPA
resource "azuread_service_principal" "spa" {
  client_id = azuread_application.spa.application_id
}

# SAML Signing Certificate in Key Vault
# (This references the Key Vault module outputs)
resource "azurerm_key_vault_certificate" "saml_signing" {
  name         = "saml-signing-cert"
  key_vault_id = var.key_vault_id

  certificate {
    contents {
      content_type = "application/x-pkcs12"
    }
  }
}
```

### modules/b2c/outputs.tf

```hcl
output "b2c_tenant_id" {
  description = "B2C tenant ID"
  value       = data.azuread_b2c_directory.main.tenant_id
}

output "api_application_id" {
  description = "API application registration client ID"
  value       = azuread_application.api.application_id
}

output "spa_application_id" {
  description = "SPA application registration client ID"
  value       = azuread_application.spa.application_id
}

output "saml_metadata_url" {
  description = "B2C SAML metadata endpoint"
  value = format(
    "https://%s.b2clogin.com/%s/B2C_1A_SAML_RelyingParty/samlp/metadata",
    replace(var.tenant_domain, ".onmicrosoft.com", ""),
    var.tenant_domain
  )
}
```

---

## 4. Module: Key Vault

### modules/key_vault/main.tf

```hcl
data "azurerm_client_config" "current" {}

resource "azurerm_key_vault" "main" {
  name                       = "kv-sdd-${var.environment}-${random_string.suffix.result}"
  location                   = var.location
  resource_group_name        = var.resource_group_name
  tenant_id                  = data.azurerm_client_config.current.tenant_id
  sku_name                   = "premium"
  soft_delete_retention_days = 90
  purge_protection_enabled   = true
  enable_rbac_authorization  = true

  network_acls {
    default_action = "Deny"
    bypass         = "AzureServices"
    ip_rules       = var.allowed_ip_addresses
  }
}

# Random suffix to ensure globally unique name
resource "random_string" "suffix" {
  length  = 6
  special = false
  upper   = false
}

# SAML Signing Certificate Secret
resource "azurerm_key_vault_secret" "saml_cert" {
  name         = "saml-signing-cert"
  value        = filebase64(var.saml_certificate_path)
  key_vault_id = azurerm_key_vault.main.id
  content_type = "application/x-pkcs12"
}

# Session Secret
resource "azurerm_key_vault_secret" "session_secret" {
  name         = "session-secret"
  value        = var.session_secret
  key_vault_id = azurerm_key_vault.main.id
}

# Redis Connection String (populated by Redis module)
resource "azurerm_key_vault_secret" "redis_connection_string" {
  name         = "redis-connection-string"
  value        = var.redis_primary_connection_string
  key_vault_id = azurerm_key_vault.main.id
}

# RBAC: Grant Key Vault Secrets User to App Service
resource "azurerm_role_assignment" "app_service_kv" {
  scope                = azurerm_key_vault.main.id
  role_definition_name = "Key Vault Secrets User"
  principal_id         = var.app_service_principal_id
}

# RBAC: Grant current user (for CI/CD) Key Vault Administrator
resource "azurerm_role_assignment" "current_user_kv" {
  scope                = azurerm_key_vault.main.id
  role_definition_name = "Key Vault Administrator"
  principal_id         = data.azurerm_client_config.current.object_id
}
```

---

## 5. Module: Redis

### modules/redis/main.tf

```hcl
resource "azurerm_redis_cache" "main" {
  name                = "redis-sdd-${var.environment}"
  location            = var.location
  resource_group_name = var.resource_group_name
  capacity            = var.capacity
  family              = "P"
  sku_name            = var.sku_name
  redis_version       = "6"
  minimum_tls_version = "1.2"

  redis_configuration {
    maxmemory_policy       = "volatile-lru"
    maxmemory_reserved     = 615  # MB — 10% of 6GB
    maxfragmentationmemory_reserved = 307 # MB — 5% of 6GB
    maxmemory_delta        = 615
    enable_authentication  = true

    # Geo-replication for multi-region (Premium only)
    # rdb_backup_enabled    = true
    # rdb_backup_frequency  = 60
    # rdb_backup_max_snapshot_count = 1
  }

  patch_schedule {
    day_of_week    = "Sunday"
    start_hour_utc = 2
  }

  lifecycle {
    prevent_destroy = var.environment == "prod"
  }
}

# Firewall rules: allow App Service outbound IPs
resource "azurerm_redis_firewall_rule" "app_service" {
  for_each            = var.app_service_outbound_ips
  name                = "app-service-${each.key}"
  redis_cache_name    = azurerm_redis_cache.main.name
  resource_group_name = var.resource_group_name
  start_ip            = each.value
  end_ip              = each.value
}
```

---

## 6. State Management

### backend.tf

```hcl
# NOTE: Backend configuration cannot use variables.
# Use partial configuration and pass values via CLI:
#
# terraform init \
#   -backend-config="resource_group_name=rg-terraform-state" \
#   -backend-config="storage_account_name=tfstatesddprod" \
#   -backend-config="container_name=tfstate" \
#   -backend-config="key=sdd/production.terraform.tfstate"

terraform {
  backend "azurerm" {
    # Values supplied via -backend-config during init
  }
}
```

### State Storage Account Setup (one-time)

```bash
# Create resource group for state
az group create --name rg-terraform-state --location eastus

# Create storage account
az storage account create \
  --name tfstatesddprod \
  --resource-group rg-terraform-state \
  --sku Standard_LRS \
  --encryption-services blob

# Create container
az storage container create \
  --name tfstate \
  --account-name tfstatesddprod

# Enable soft delete for blob (recovery from accidental deletion)
az storage account blob-service-properties update \
  --account-name tfstatesddprod \
  --enable-versioning true \
  --enable-delete-retention true \
  --delete-retention-days 30
```

---

## 7. Apply Workflow

### Standard Workflow

```bash
# 1. Initialize Terraform
cd terraform
terraform init \
  -backend-config="resource_group_name=rg-terraform-state" \
  -backend-config="storage_account_name=tfstatesddprod" \
  -backend-config="container_name=tfstate" \
  -backend-config="key=sdd/production.terraform.tfstate"

# 2. Format and validate
terraform fmt -recursive
terraform validate

# 3. Plan (review changes)
terraform plan -out=tfplan \
  -var-file="terraform.tfvars" \
  -var="saml_certificate_password=$TF_VAR_saml_certificate_password" \
  -var="session_secret=$TF_VAR_session_secret" \
  -var="dynatrace_api_token=$TF_VAR_dynatrace_api_token"

# 4. Review plan output carefully
# Check: resource creation/destruction counts, sensitive values masked

# 5. Apply (after approval)
terraform apply tfplan

# 6. Verify
terraform output
```

### CI/CD Pipeline Integration (GitHub Actions)

```yaml
# .github/workflows/terraform.yml
name: Terraform

on:
  push:
    branches: [main]
    paths: ['terraform/**']
  pull_request:
    paths: ['terraform/**']

env:
  ARM_CLIENT_ID: ${{ secrets.ARM_CLIENT_ID }}
  ARM_CLIENT_SECRET: ${{ secrets.ARM_CLIENT_SECRET }}
  ARM_TENANT_ID: ${{ secrets.ARM_TENANT_ID }}
  ARM_SUBSCRIPTION_ID: ${{ secrets.ARM_SUBSCRIPTION_ID }}

jobs:
  terraform:
    runs-on: ubuntu-latest
    defaults:
      run:
        working-directory: terraform

    steps:
      - uses: actions/checkout@v4

      - uses: hashicorp/setup-terraform@v3
        with:
          terraform_version: "1.7"

      - name: Terraform Init
        run: |
          terraform init \
            -backend-config="resource_group_name=rg-terraform-state" \
            -backend-config="storage_account_name=tfstatesddprod" \
            -backend-config="container_name=tfstate" \
            -backend-config="key=sdd/production.terraform.tfstate"

      - name: Terraform Format Check
        run: terraform fmt -check -recursive

      - name: Terraform Validate
        run: terraform validate

      - name: Terraform Plan
        run: terraform plan -out=tfplan
        env:
          TF_VAR_saml_certificate_password: ${{ secrets.SAML_CERT_PASSWORD }}
          TF_VAR_session_secret: ${{ secrets.SESSION_SECRET }}
          TF_VAR_dynatrace_api_token: ${{ secrets.DYNATRACE_API_TOKEN }}

      - name: Terraform Apply (main only)
        if: github.ref == 'refs/heads/main'
        run: terraform apply -auto-approve tfplan
```

---

## 8. Destroy Workflow

```bash
# 1. Review what will be destroyed
terraform plan -destroy -out=tfdestroy

# 2. Manually remove protect_destroy lifecycle blocks if needed
#    (e.g., production Redis has prevent_destroy)

# 3. Destroy
terraform apply tfdestroy

# 4. Verify all resources removed
az resource list --resource-group rg-sdd-prod
```

### Safeguards

```hcl
# In production resources, add lifecycle blocks:
lifecycle {
  prevent_destroy = true
  ignore_changes  = [tags["LastModified"]]
}
```

---

## 9. Multi-Environment Strategy

### Workspace Approach

```bash
# Create workspaces
terraform workspace new dev
terraform workspace new staging
terraform workspace new prod

# Use workspace in variable files:
# terraform.tfvars for commons
# dev.tfvars, staging.tfvars, prod.tfvars for env-specific

# Select and apply
terraform workspace select staging
terraform plan -var-file="staging.tfvars"
terraform apply
```

### Directory Approach (Recommended for isolation)

```
terraform/
├── environments/
│   ├── dev/
│   │   ├── main.tf -> ../../modules/
│   │   ├── terraform.tfvars
│   │   └── backend.tf
│   ├── staging/
│   │   ├── main.tf -> ../../modules/
│   │   ├── terraform.tfvars
│   │   └── backend.tf
│   └── prod/
│       ├── main.tf -> ../../modules/
│       ├── terraform.tfvars
│       └── backend.tf
```

---

## 10. Common Errors and Fixes

| Error | Cause | Fix |
|-------|-------|-----|
| `A resource with the ID already exists` | Resource name collision | Add `random_string` suffix to globally unique resources |
| `Error: backend state lock` | Another apply in progress | Wait or force-unlock: `terraform force-unlock <LOCK_ID>` |
| `Error: building AzureRM Client` | Authentication not configured | Run `az login` or set ARM_* environment variables |
| `B2C directory not found` | Tenant domain not created | Create B2C tenant manually first (not supported in Terraform) |
| `Key Vault name not globally unique` | Name collision | Use `random_string` suffix |
| `Key Vault soft-delete prevents recreation` | Soft-deleted vault with same name | Purge soft-deleted vault or use different name |

---

## 11. Best Practices

1. **Never commit terraform.tfvars** — contains secrets; use CI/CD secret variables
2. **Use remote state** — Azure Storage with state locking prevents conflicts
3. **Pin provider versions** — avoid unexpected breaking changes
4. **`terraform fmt` in CI** — enforce consistent formatting
5. **Use `prevent_destroy`** on stateful resources (databases, Key Vault)
6. **Tag everything** — `Environment`, `Project`, `ManagedBy`, `Team`
7. **Use modules** for reusable components across environments
8. **Validate before merge** — `terraform plan` on PRs
9. **Export sensitive outputs carefully** — use `sensitive = true` in outputs
10. **Document manual steps** — B2C tenant creation, DNS configuration, certificate issuance