variable "region" {
  description = "AWS region for the site bucket. CloudFront itself is global."
  type        = string
  default     = "us-east-1"
}

variable "state_bucket" {
  description = "Terraform state bucket (the bootstrap stack's state_bucket output), for reading the API stack's outputs. Passed at plan time so the account id stays out of the repo."
  type        = string
}
