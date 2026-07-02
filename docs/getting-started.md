# Getting Started — SDD Framework

## Prerequisites

| Tool | Version | Purpose |
|------|---------|---------|
| Node.js | ≥ 18 LTS | NestJS, Passport middleware, Angular |
| .NET SDK | 4.7.2+ | .NET Framework backend |
| Angular CLI | ≥ 15 | Frontend development |
| Terraform | ≥ 1.5 | Infrastructure as Code |
| Azure CLI | ≥ 2.50 | Azure resource management |
| Git | ≥ 2.40 | Version control |

## Quick Start

### 1. Clone Repository

```bash
git clone https://github.com/JACB91/SDD.git
cd SDD
```

### 2. Install Passport Middleware Dependencies

```bash
cd src/auth/passport-middleware
npm install
npm run build
```

### 3. Run NestJS Backend

```bash
cd src/backend/nestjs
npm install
npm run start:dev
```

### 4. Run Angular Frontend

```bash
cd src/frontend/angular
npm install
ng serve
```

### 5. Deploy Infrastructure

```bash
cd infrastructure/terraform

# Login to Azure
az login

# Initialize Terraform
terraform init

# Plan deployment (dev)
terraform plan -var-file="environments/dev.tfvars"

# Apply
terraform apply -var-file="environments/dev.tfvars"
```

## Environment Configuration

### Required Environment Variables

```bash
# NestJS / Passport
export B2C_TENANT_NAME="your-tenant"
export B2C_POLICY_NAME="B2C_1A_SignUpOrSignin"
export B2C_SAML_ISSUER="https://your-tenant.b2clogin.com/..."
export SAML_CERT="-----BEGIN CERTIFICATE-----..."
export SESSION_SECRET="your-session-secret"
export JWT_SECRET="your-jwt-secret"

# Dynatrace
export DT_TENANT_URL="https://abc123.live.dynatrace.com"
export DT_API_TOKEN="dt0c01..."

# Azure
export ARM_SUBSCRIPTION_ID="..."
export ARM_TENANT_ID="..."
```

## Verify Installation

```bash
# Check NestJS health
curl http://localhost:3000/health

# Check SAML metadata endpoint
curl http://localhost:3000/auth/saml/metadata

# Run tests
cd src/auth/passport-middleware && npm test
cd src/backend/nestjs && npm test
```

## Next Steps

1. Read the [Architecture Overview](architecture.md)
2. Follow the [SAML Integration Guide](saml-integration-guide.md)
3. Set up [Dynatrace Monitoring](dynatrace-setup.md)
4. Review the [Example Spec](../specs/examples/auth-flow.spec.md)
