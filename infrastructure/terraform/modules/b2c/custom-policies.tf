# =============================================================================
# B2C Custom Policies — Upload Logic
# =============================================================================

# This file references the XML policies in src/auth/azure-ad-b2c/custom-policies/
# and manages their upload to B2C via the Microsoft Graph API.
#
# Policy upload order matters:
#   1. TrustFrameworkBase.xml  (must exist first)
#   2. TrustFrameworkExtensions.xml
#   3. SignUpOrSignin.xml      (RelyingParty — user journey)
#   4. SAML-RelyingParty.xml  (RelyingParty — SAML-specific)

locals {
  policy_dir  = "${path.module}/../../../src/auth/azure-ad-b2c/custom-policies"
  policies    = toset([
    "TrustFrameworkBase.xml",
    "TrustFrameworkExtensions.xml",
    "SignUpOrSignin.xml",
    "SAML-RelyingParty.xml",
  ])
}

# Upload each policy via Graph API
resource "terraform_data" "policy_upload" {
  for_each = local.policies

  triggers_replace = [
    filesha256("${local.policy_dir}/${each.key}")
  ]

  provisioner "local-exec" {
    command = <<-EOT
      az rest --method PUT         --uri "https://graph.microsoft.com/beta/trustframework/policies/B2C_1A_${replace(each.key, ".xml", "")}"         --headers "Content-Type=application/xml"         --body "@${local.policy_dir}/${each.key}"         --only-show-errors
    EOT
    interpreter = ["bash", "-c"]
  }
}
