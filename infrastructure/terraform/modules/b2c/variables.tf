variable "b2c_tenant_name" {
  description = "B2C tenant name"
  type        = string
}

variable "b2c_tenant_id" {
  description = "B2C tenant ID"
  type        = string
}

variable "environment" {
  description = "Deployment environment"
  type        = string
}

variable "saml_signing_certificate" {
  description = "SAML signing certificate (.cer, base64)"
  type        = string
  sensitive   = true
}

variable "saml_signing_key" {
  description = "SAML signing key (.pfx, base64)"
  type        = string
  sensitive   = true
}

variable "spa_redirect_uri" {
  description = "SPA production redirect URI"
  type        = string
  default     = "https://app.example.com/auth-callback"
}

output "tenant_id" {
  value = var.b2c_tenant_id
}

output "spa_client_id" {
  value = azuread_application.spa.client_id
}

output "api_client_id" {
  value = azuread_application.api.client_id
}
