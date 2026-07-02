# Dynatrace Setup — SDD Framework

## Overview

Dynatrace provides full-stack observability: RUM for Angular, OpenTelemetry for Node.js, and OneAgent for .NET Framework.

## Architecture

```
┌──────────────┐     ┌──────────────┐     ┌──────────────┐
│ Angular App  │────►│ NestJS API   │────►│ .NET Backend │
│ (RUM JS)     │     │ (@dynatrace/ │     │ (OneAgent)   │
│              │     │  oneagent)   │     │              │
└──────┬───────┘     └──────┬───────┘     └──────┬───────┘
       │                    │                    │
       └────────────────────┼────────────────────┘
                            ▼
                   ┌────────────────┐
                   │  Dynatrace      │
                   │  SaaS/Managed   │
                   └────────────────┘
```

## Step 1: Get Dynatrace Credentials

1. Log in to Dynatrace tenant: `https://{tenant-id}.live.dynatrace.com`
2. Generate API token: Settings → Integration → Access Tokens
   - Scopes: `openTelemetryTrace.ingest`, `metrics.ingest`, `DataExport`
3. Note: Tenant URL and API token

## Step 2: Angular RUM Setup

Add to `index.html`:

```html
<script type="text/javascript" src="https://js-cdn.dynatrace.com/jstag/..." crossorigin="anonymous"></script>
```

Or via Angular service (see `infrastructure/dynatrace/adapters/angular-logger.ts`):

```typescript
import { DTRumLogger } from './dynatrace/angular-logger';

const rumLogger = new DTRumLogger({
  applicationId: 'YOUR_APP_ID',
  tenantUrl: 'https://abc123.live.dynatrace.com'
});

// Custom user action
rumLogger.trackAction('user_login', { method: 'saml' });
```

## Step 3: Node.js Setup (NestJS + Passport)

```bash
npm install @dynatrace/oneagent @opentelemetry/api @opentelemetry/sdk-node
```

### Auto-Instrumentation

```typescript
// main.ts — first line
import './dynatrace/node-logger';

async function bootstrap() {
  // ... NestJS bootstrap
}
```

### Custom Spans

```typescript
import { trace } from '@opentelemetry/api';

const tracer = trace.getTracer('saml-auth');

export async function validateAssertion(assertion: string) {
  return tracer.startActiveSpan('saml.validate', async (span) => {
    try {
      span.setAttribute('saml.issuer', extractIssuer(assertion));
      const result = await parseAndValidate(assertion);
      span.setStatus({ code: SpanStatusCode.OK });
      return result;
    } catch (error) {
      span.setStatus({ code: SpanStatusCode.ERROR, message: error.message });
      throw error;
    } finally {
      span.end();
    }
  });
}
```

## Step 4: .NET Framework Setup

Install Dynatrace OneAgent:

```powershell
# Windows Server
Invoke-WebRequest -Uri "https://{tenant-id}.live.dynatrace.com/api/v1/deployment/installer/agent/windows/default" -OutFile "Dynatrace-OneAgent.exe"
.\Dynatrace-OneAgent.exe /quiet INSTALL_PATH="C:\Program Files\Dynatrace\OneAgent"
```

Or deploy via Terraform VM extension.

### Custom Request Attributes

```csharp
// In Global.asax.cs or middleware
var action = System.Web.HttpContext.Current.Request.Url.AbsolutePath;
Dynatrace.API.AddCustomRequestAttribute("saml.operation", action);
```

## Step 5: Terraform Configuration

```hcl
# infrastructure/dynatrace/terraform/dynatrace.tf
resource "dynatrace_management_zone" "sdd" {
  name = "SDD-Framework"
  rules {
    type    = "SERVICE"
    enabled = true
    conditions {
      key     = "HOST_GROUP_NAME"
      compare = "STRING_CONTAINS"
      value   = "sdd"
    }
  }
}
```

## Step 6: Dashboards

### Auth Dashboard Metrics

- Login success rate (%)
- Login latency (p50, p95, p99)
- SAML assertion validation time
- Token refresh success rate
- Active sessions count

### Infrastructure Dashboard

- CPU/Memory per service
- Request rate per endpoint
- Error rate by status code
- Dependency health (B2C, Redis, SQL)

## Step 7: Alerts

```hcl
resource "dynatrace_alerting_profile" "auth_errors" {
  display_name = "Auth Error Spike"
  rules {
    severity_level = "PERFORMANCE"
    tag_filter {
      include_mode = "INCLUDE_ALL"
      tag_filter {
        context = "CONTEXTLESS"
        key     = "service"
        value   = "auth-middleware"
      }
    }
    delay_in_minutes = 5
  }
}
```

## Log Format

All services must output structured JSON logs:

```json
{
  "timestamp": "2026-07-01T20:00:00Z",
  "level": "INFO",
  "service": "passport-middleware",
  "operation": "saml_validate",
  "duration_ms": 45,
  "user_id_hash": "sha256:abc123...",
  "tenant": "contosob2c",
  "result": "success"
}
```

## Verification

```bash
# Check OneAgent connectivity
curl https://{tenant-id}.live.dynatrace.com/api/v1/time

# Verify RUM data
# Dynatrace UI → Frontend → Your Application

# Verify OpenTelemetry spans
# Dynatrace UI → Distributed Traces → Filter by service
