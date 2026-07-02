# =============================================================================
# SDD Framework — Terraform Variables
# =============================================================================

# -----------------------------------------------------------------------------
# Environment
# -----------------------------------------------------------------------------
variable "environment" {
  description = "Deployment environment (dev, staging, prod)"
  type        = string

  validation {
    condition     = contains(["dev", "staging", "prod"], var.environment)
    error_message = "Environment must be dev, staging, or prod."
  }
}

variable "location" {
  description = "Azure region for resources"
  type        = string
  default     = "East US"
}

# -----------------------------------------------------------------------------
# B2C Configuration
# -----------------------------------------------------------------------------
variable "b2c_tenant_name" {
  description = "Azure AD B2C tenant name (without .onmicrosoft.com)"
  type        = string
}

variable "b2c_tenant_id" {
  description = "Azure AD B2C tenant ID"
  type        = string
  sensitive   = true
}

variable "b2c_policy_name" {
  description = "Default B2C custom policy name for sign-up/sign-in"
  type        = string
  default     = "B2C_1A_SAML_SignUpOrSignin"
}

variable "saml_signing_certificate" {
  description = "Base64-encoded SAML signing certificate (.cer)"
  type        = string
  sensitive   = true
}

variable "saml_signing_key" {
  description = "Base64-encoded SAML signing key (.pfx)"
  type        = string
  sensitive   = true
}

# -----------------------------------------------------------------------------
# App Service
# -----------------------------------------------------------------------------
variable "app_service_plan_sku" {
  description = "SKU for App Service Plan"
  type        = string
  default     = "S1"

  validation {
    condition     = contains(["B1", "B2", "B3", "S1", "S2", "S3", "P1V2", "P2V2", "P3V2"], var.app_service_plan_sku)
    error_message = "Invalid App Service Plan SKU."
  }
}

# -----------------------------------------------------------------------------
# Dynatrace
# -----------------------------------------------------------------------------
variable "dynatrace_tenant_url" {
  description = "Dynatrace tenant URL"
  type        = string
  sensitive   = true
  default     = ""
}

variable "dynatrace_api_token" {
  description = "Dynatrace API token"
  type        = string
  sensitive   = true
  default     = ""
}

# -----------------------------------------------------------------------------
# Tags
# -----------------------------------------------------------------------------
variable "tags" {
  description = "Additional resource tags"
  type        = map(string)
  default     = {}
}
