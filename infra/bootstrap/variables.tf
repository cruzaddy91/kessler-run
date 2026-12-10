variable "region" {
  description = "AWS region for the state bucket and IAM-adjacent resources."
  type        = string
  default     = "us-east-1"
}

variable "oidc_subject_prefix" {
  description = <<-EOT
    OIDC subject prefix GitHub issues for this repository. New repositories use immutable subjects
    (owner and repository with their numeric ids), so a deleted and recreated repository with the
    same name cannot assume the role. Read it with:
    gh api repos/<owner>/<repo>/actions/oidc/customization/sub --jq .sub_claim_prefix
  EOT
  type        = string
  default     = "repo:cruzaddy91@165935673/kessler-run@1491791522"
}

variable "monthly_budget_usd" {
  description = "Monthly cost ceiling for resources tagged Project=kessler-run."
  type        = string
  default     = "5"
}

variable "budget_email" {
  description = "Address that receives budget alerts. Set in terraform.tfvars (gitignored), never committed."
  type        = string
  sensitive   = true
}
