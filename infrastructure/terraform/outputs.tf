# =============================================================================
# SDD Framework — Terraform Outputs
# =============================================================================

output "resource_group_name" {
  description = "Name of the resource group"
  value       = azurerm_resource_group.sdd.name
}

output "b2c_tenant_id" {
  description = "B2C tenant ID"
  value       = module.b2c.tenant_id
  sensitive   = true
}

output "b2c_policy_endpoints" {
  description = "B2C custom policy endpoints"
  value = {
    sign_up_sign_in = "https://${var.b2c_tenant_name}.b2clogin.com/${var.b2c_tenant_name}.onmicrosoft.com/${var.b2c_policy_name}/samlp/sso/login"
    metadata        = "https://${var.b2c_tenant_name}.b2clogin.com/${var.b2c_tenant_name}.onmicrosoft.com/${var.b2c_policy_name}/samlp/metadata"
  }
}

output "spa_client_id" {
  description = "B2C SPA application client ID"
  value       = module.b2c.spa_client_id
}

output "api_client_id" {
  description = "B2C API application client ID"
  value       = module.b2c.api_client_id
}

output "app_service_url" {
  description = "App Service default hostname"
  value       = module.app_service.default_hostname
}

output "app_insights_instrumentation_key" {
  description = "Application Insights instrumentation key"
  value       = module.app_service.instrumentation_key
  sensitive   = true
}

output "key_vault_uri" {
  description = "Key Vault URI"
  value       = azurerm_key_vault.sdd.vault_uri
}

output "dynatrace_environment_id" {
  description = "Dynatrace environment ID for agent configuration"
  value       = var.dynatrace_tenant_url != "" ? replace(var.dynatrace_tenant_url, "https://", "") : ""
}
