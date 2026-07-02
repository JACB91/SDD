variable "environment" {
  description = "Deployment environment"
  type        = string
}

variable "location" {
  description = "Azure region"
  type        = string
}

variable "resource_group_name" {
  description = "Resource group name"
  type        = string
}

variable "app_service_plan_sku" {
  description = "App Service Plan SKU"
  type        = string
  default     = "B1"
}

variable "b2c_tenant_name" {
  description = "B2C tenant name"
  type        = string
}

variable "b2c_policy_name" {
  description = "B2C custom policy name"
  type        = string
}

variable "b2c_client_id" {
  description = "B2C SPA client ID"
  type        = string
}

variable "b2c_api_client_id" {
  description = "B2C API client ID"
  type        = string
}

variable "key_vault_id" {
  description = "Key Vault resource ID for secrets"
  type        = string
}

output "default_hostname" {
  value = azurerm_linux_web_app.api.default_hostname
}

output "instrumentation_key" {
  value     = azurerm_application_insights.main.instrumentation_key
  sensitive = true
}
