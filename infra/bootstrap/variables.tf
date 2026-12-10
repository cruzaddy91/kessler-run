variable "region" {
  description = "AWS region for the state bucket and IAM-adjacent resources."
  type        = string
  default     = "us-east-1"
}

variable "github_repo" {
  description = "owner/name of the GitHub repository allowed to assume the deploy role."
  type        = string
  default     = "cruzaddy91/kessler-run"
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
