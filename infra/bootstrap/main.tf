# Bootstrap stack: the pieces every other stack depends on, applied once by hand.
#
#   1. Remote state bucket (versioned, encrypted, TLS only, no public access). Later stacks lock with
#      S3 native lock files, so no DynamoDB lock table is needed.
#   2. GitHub Actions OIDC provider and a deploy role scoped to this repository's main branch, so CI
#      deploys with short-lived credentials and no access keys are ever stored in GitHub.
#   3. A monthly cost budget that emails before the project gets expensive.
#
# This stack keeps its own state locally (it creates the bucket the others use). The state file is
# gitignored; losing it only means importing these resources again.

terraform {
  required_version = ">= 1.10"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.74.0"
    }
  }
}

provider "aws" {
  region = var.region
  default_tags {
    tags = {
      Project   = "kessler-run"
      Stack     = "bootstrap"
      ManagedBy = "terraform"
    }
  }
}

data "aws_caller_identity" "current" {}

locals {
  state_bucket = "kessler-run-tfstate-${data.aws_caller_identity.current.account_id}"
}

# --- Remote state ------------------------------------------------------------

resource "aws_s3_bucket" "state" {
  bucket = local.state_bucket
}

resource "aws_s3_bucket_versioning" "state" {
  bucket = aws_s3_bucket.state.id
  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "state" {
  bucket = aws_s3_bucket.state.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_s3_bucket_public_access_block" "state" {
  bucket                  = aws_s3_bucket.state.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_policy" "state_tls_only" {
  bucket = aws_s3_bucket.state.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Sid       = "DenyInsecureTransport"
      Effect    = "Deny"
      Principal = "*"
      Action    = "s3:*"
      Resource  = [aws_s3_bucket.state.arn, "${aws_s3_bucket.state.arn}/*"]
      Condition = { Bool = { "aws:SecureTransport" = "false" } }
    }]
  })
}

# --- GitHub Actions OIDC -----------------------------------------------------

resource "aws_iam_openid_connect_provider" "github" {
  url            = "https://token.actions.githubusercontent.com"
  client_id_list = ["sts.amazonaws.com"]
}

# Only jobs running in this repository's "production" environment can assume the role. A job that
# declares an environment gets a subject of <prefix>:environment:<name> (not the branch ref), and the
# environment itself only accepts deployments from main. The prefix is GitHub's immutable form.
data "aws_iam_policy_document" "deploy_trust" {
  statement {
    actions = ["sts:AssumeRoleWithWebIdentity"]
    principals {
      type        = "Federated"
      identifiers = [aws_iam_openid_connect_provider.github.arn]
    }
    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:aud"
      values   = ["sts.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:sub"
      values   = ["${var.oidc_subject_prefix}:environment:production"]
    }
  }
}

resource "aws_iam_role" "deploy" {
  name                 = "kessler-run-github-deploy"
  assume_role_policy   = data.aws_iam_policy_document.deploy_trust.json
  max_session_duration = 3600
}

# Phase 0 permissions publish the static site and invalidate the CDN; Phase 2 adds API code deploys.
# CI reads the bucket, distribution, and function from repository variables, so it never needs
# Terraform state. Each phase widens this policy in the same commit that needs it, so the role never
# holds unused rights.
data "aws_iam_policy_document" "deploy" {
  statement {
    sid       = "SitePublish"
    actions   = ["s3:PutObject", "s3:DeleteObject", "s3:ListBucket", "s3:GetObject"]
    resources = ["arn:aws:s3:::kessler-run-site-*", "arn:aws:s3:::kessler-run-site-*/*"]
  }
  statement {
    sid       = "CdnInvalidate"
    actions   = ["cloudfront:CreateInvalidation", "cloudfront:GetInvalidation"]
    resources = ["arn:aws:cloudfront::${data.aws_caller_identity.current.account_id}:distribution/*"]
    condition {
      test     = "StringEquals"
      variable = "aws:ResourceTag/Project"
      values   = ["kessler-run"]
    }
  }
  # Phase 2: ship new API code. Code only, never configuration, permissions, or invocation.
  # GetFunction lets the job wait until the new code is live before the smoke test.
  statement {
    sid       = "ApiCodeDeploy"
    actions   = ["lambda:UpdateFunctionCode", "lambda:GetFunction"]
    resources = ["arn:aws:lambda:${var.region}:${data.aws_caller_identity.current.account_id}:function:kessler-run-api*"]
  }
}

resource "aws_iam_role_policy" "deploy" {
  name   = "kessler-run-deploy"
  role   = aws_iam_role.deploy.id
  policy = data.aws_iam_policy_document.deploy.json
}

# --- Cost guardrail ----------------------------------------------------------

resource "aws_budgets_budget" "monthly" {
  name         = "kessler-run-monthly"
  budget_type  = "COST"
  limit_amount = var.monthly_budget_usd
  limit_unit   = "USD"
  time_unit    = "MONTHLY"

  cost_filter {
    name   = "TagKeyValue"
    values = ["user:Project$kessler-run"]
  }

  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = 80
    threshold_type             = "PERCENTAGE"
    notification_type          = "FORECASTED"
    subscriber_email_addresses = [var.budget_email]
  }

  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = 100
    threshold_type             = "PERCENTAGE"
    notification_type          = "ACTUAL"
    subscriber_email_addresses = [var.budget_email]
  }
}
