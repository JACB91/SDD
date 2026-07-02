# =============================================================================
# Dynatrace Configuration — Terraform
# =============================================================================

terraform {
  required_providers {
    dynatrace = {
      source  = "dynatrace-oss/dynatrace"
      version = "~> 1.0"
    }
  }
}

# -----------------------------------------------------------------------------
# Provider Configuration
# -----------------------------------------------------------------------------
provider "dynatrace" {
  dt_env_url    = var.dynatrace_tenant_url
  dt_api_token  = var.dynatrace_api_token
}

# -----------------------------------------------------------------------------
# Management Zones
# -----------------------------------------------------------------------------
resource "dynatrace_management_zone" "sdd_environment" {
  name = "SDD-${var.environment}"

  rules {
    type    = "SERVICE"
    enabled = true

    conditions {
      key = {
        attribute = "HOST_GROUP_NAME"
      }
      comparison_info {
        type     = "STRING"
        operator = "CONTAINS"
        value    = "sdd-${var.environment}"
        negate   = false
      }
    }
  }
}

# -----------------------------------------------------------------------------
# Auto-Tagging Rules
# -----------------------------------------------------------------------------
resource "dynatrace_auto_tag" "environment" {
  name = "Environment"

  rules {
    type  = "SERVICE"
    value_format = var.environment

    conditions {
      key = {
        attribute = "HOST_GROUP_NAME"
      }
      comparison_info {
        type     = "STRING"
        operator = "CONTAINS"
        value    = var.environment
        negate   = false
      }
    }
  }
}

resource "dynatrace_auto_tag" "service_type" {
  name = "ServiceType"

  rules {
    type  = "SERVICE"
    value_format = "{ProcessGroup:DetectedName}"

    conditions {
      key = {
        attribute = "PROCESS_GROUP_PREDEFINED_METADATA"
        dynamic_key = {
          source = "PROCESS_GROUP"
          key    = "SERVICE_TYPE"
        }
      }
      comparison_info {
        type     = "STRING"
        operator = "EXISTS"
        value    = null
        negate   = false
      }
    }
  }
}

# -----------------------------------------------------------------------------
# Alerting Profiles
# -----------------------------------------------------------------------------
resource "dynatrace_alerting_profile" "auth_errors" {
  display_name = "SDD Auth Error Spike — ${var.environment}"
  severity_rules {
    severity_level        = "PERFORMANCE"
    delay_in_minutes      = 5
    tag_filter_include_mode = "INCLUDE_ALL"
    tag_filter {
      context = "CONTEXTLESS"
      key     = "Environment"
      value   = var.environment
    }
  }
}

resource "dynatrace_alerting_profile" "high_latency" {
  display_name = "SDD High Latency — ${var.environment}"
  severity_rules {
    severity_level        = "RESOURCE_CONTENTION"
    delay_in_minutes      = 10
    tag_filter_include_mode = "INCLUDE_ALL"
    tag_filter {
      context = "CONTEXTLESS"
      key     = "ServiceType"
      value   = "auth-middleware"
    }
  }
}

# -----------------------------------------------------------------------------
# Request Attributes
# -----------------------------------------------------------------------------
resource "dynatrace_request_attribute" "auth_operation" {
  display_name  = "AuthOperation"
  data_type     = "STRING"
  enabled       = true
  data_sources {
    capture_period = "AFTER"
    capturing_and_location {
      capture  = "BETWEEN"
      location = "REQUEST_HEADER"
    }
    processing_steps {
      type = "SUBSTRING"
      substring {
        begin_marker    = "X-Auth-Operation="
        end_marker      = ";"
        case_insensitive = true
      }
    }
  }
}

# -----------------------------------------------------------------------------
# Dashboard
# -----------------------------------------------------------------------------
resource "dynatrace_dashboard" "sdd_auth" {
  dashboard_metadata {
    name   = "SDD Authentication Dashboard — ${var.environment}"
    shared = true
    owner  = var.dynatrace_owner_email
  }

  tiles {
    name    = "Login Success Rate"
    tile_type = "SINGLE_VALUE"

    filter {
      timeframe = "-1h"
      management_zone {
        id = dynatrace_management_zone.sdd_environment.id
      }
    }
    chart_metric {
      metric          = "builtin:service.keyRequest.errors.fourxx.count"
      aggregation     = "SUM"
      dimension_key   = "dt.entity.service"
      unknown_value_behavior = "HIDE"
    }
  }

  tiles {
    name    = "Auth Latency (p95)"
    tile_type = "SINGLE_VALUE"

    filter {
      timeframe = "-1h"
      management_zone {
        id = dynatrace_management_zone.sdd_environment.id
      }
    }
    chart_metric {
      metric          = "builtin:service.keyRequest.response.time"
      aggregation     = "PERCENTILE"
      percentile      = 95
      dimension_key   = "dt.entity.service"
      unknown_value_behavior = "HIDE"
    }
  }
}

# -----------------------------------------------------------------------------
# Variables
# -----------------------------------------------------------------------------
variable "environment" {
  description = "Environment name (dev, staging, prod)"
  type        = string
}

variable "dynatrace_tenant_url" {
  description = "Dynatrace tenant URL (https://abc123.live.dynatrace.com)"
  type        = string
  sensitive   = true
}

variable "dynatrace_api_token" {
  description = "Dynatrace API token with Read/Write configuration scope"
  type        = string
  sensitive   = true
}

variable "dynatrace_owner_email" {
  description = "Dashboard owner email"
  type        = string
  default     = "ops@sdd-framework.com"
}
