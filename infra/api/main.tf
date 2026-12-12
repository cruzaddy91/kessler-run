# API stack: the verified leaderboard behind the site's CloudFront distribution (ADR 0004, 0005).
#
#   CloudFront /v1/*  -->  API Gateway HTTP API (throttled)  -->  Lambda (arm64, Python 3.12)  -->  DynamoDB
#
# The site stack reads this stack's outputs from remote state to add the /v1/* origin, so apply this
# stack first. CI updates the function code on every merge to main (lambda:UpdateFunctionCode only);
# Terraform owns everything else, and ignores code changes so a plan never rolls the code back.

terraform {
  required_version = ">= 1.10"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.74.0"
    }
  }
  # Same bucket as the site stack, passed at init so the account id stays out of the repo:
  # terraform init -backend-config="bucket=$(terraform -chdir=../bootstrap output -raw state_bucket)"
  backend "s3" {
    bucket       = "set-at-init"
    key          = "api/terraform.tfstate"
    region       = "us-east-1"
    encrypt      = true
    use_lockfile = true
  }
}

provider "aws" {
  region = var.region
  default_tags {
    tags = {
      Project   = "kessler-run"
      Stack     = "api"
      ManagedBy = "terraform"
    }
  }
}

locals {
  name = "kessler-run-api"
}

# --- Data ----------------------------------------------------------------------------------------
# One table, two item types (sessions and runs), and a sparse index that is the leaderboard. The
# access patterns are in ADR 0005. On demand billing, so an idle game costs nothing.

resource "aws_dynamodb_table" "main" {
  name                        = "kessler-run"
  billing_mode                = "PAY_PER_REQUEST"
  hash_key                    = "pk"
  range_key                   = "sk"
  deletion_protection_enabled = true

  attribute {
    name = "pk"
    type = "S"
  }
  attribute {
    name = "sk"
    type = "S"
  }
  attribute {
    name = "gsi1pk"
    type = "S"
  }
  attribute {
    name = "gsi1sk"
    type = "S"
  }

  global_secondary_index {
    name               = "gsi1"
    projection_type    = "INCLUDE"
    non_key_attributes = ["runId", "playerName", "score", "wave", "ticks", "createdMs", "ranked"]
    key_schema {
      attribute_name = "gsi1pk"
      key_type       = "HASH"
    }
    key_schema {
      attribute_name = "gsi1sk"
      key_type       = "RANGE"
    }
  }

  # Expired sessions are deleted by DynamoDB. The API also checks expiresAt itself, because TTL
  # deletion can lag by hours.
  ttl {
    attribute_name = "ttl"
    enabled        = true
  }

  point_in_time_recovery {
    enabled = true
  }

  # Encrypted with the AWS managed KMS key for DynamoDB (aws/dynamodb), so key use is in CloudTrail.
  server_side_encryption {
    enabled = true
  }
}

# --- Logs ----------------------------------------------------------------------------------------

resource "aws_cloudwatch_log_group" "lambda" {
  name              = "/aws/lambda/${local.name}"
  retention_in_days = 14
}

resource "aws_cloudwatch_log_group" "access" {
  name              = "/aws/apigateway/${local.name}"
  retention_in_days = 14
}

# --- Function ------------------------------------------------------------------------------------

data "aws_iam_policy_document" "lambda_trust" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["lambda.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "lambda" {
  name               = "${local.name}-exec"
  assume_role_policy = data.aws_iam_policy_document.lambda_trust.json
}

# Least privilege. Write its own log streams, and read and write items in its one table and index.
# No Scan, no DeleteItem, no table management. TransactWriteItems is authorized per item as
# UpdateItem and PutItem, so it needs no action of its own.
data "aws_iam_policy_document" "lambda" {
  statement {
    sid       = "Logs"
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents"]
    resources = ["${aws_cloudwatch_log_group.lambda.arn}:*"]
  }
  # Only when a lake stream is configured. One action on one stream, nothing else on Firehose.
  dynamic "statement" {
    for_each = var.lake_stream_arn == "" ? [] : [var.lake_stream_arn]
    content {
      sid       = "Lake"
      actions   = ["firehose:PutRecord"]
      resources = [statement.value]
    }
  }
  # The interim path: JSON lines into one prefix of the lake bucket. One action, one prefix.
  dynamic "statement" {
    for_each = var.lake_bucket == "" ? [] : [var.lake_bucket]
    content {
      sid       = "LakeRaw"
      actions   = ["s3:PutObject"]
      resources = ["arn:aws:s3:::${statement.value}/events-raw/*"]
    }
  }
  statement {
    sid       = "Table"
    actions   = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:Query"]
    resources = [aws_dynamodb_table.main.arn, "${aws_dynamodb_table.main.arn}/index/gsi1"]
  }
}

resource "aws_iam_role_policy" "lambda" {
  name   = "${local.name}-exec"
  role   = aws_iam_role.lambda.id
  policy = data.aws_iam_policy_document.lambda.json
}

resource "aws_lambda_function" "api" {
  function_name = local.name
  role          = aws_iam_role.lambda.arn
  runtime       = "python3.12"
  architectures = ["arm64"]
  handler       = "kessler_api.lambda_handler.handler"
  # Built by `make lambda-zip`. Only the first apply uses it; CI ships every later version.
  filename         = var.lambda_zip
  source_code_hash = filebase64sha256(var.lambda_zip)
  # 1769 MB is one full vCPU, which the replay needs: the worst-case capped run replays in about
  # 4 s on a laptop core (ADR 0004). The timeout leaves room under API Gateway's 30 s limit.
  memory_size                    = var.memory_mb
  timeout                        = 20
  reserved_concurrent_executions = var.reserved_concurrency

  environment {
    variables = merge(
      {
        KESSLER_REPOSITORY = "dynamodb"
        KESSLER_TABLE      = aws_dynamodb_table.main.name
      },
      # The stream name is the last path segment of its ARN.
      var.lake_stream_arn == "" ? {} : { KESSLER_LAKE_STREAM = element(split("/", var.lake_stream_arn), 1) },
      var.lake_bucket == "" ? {} : { KESSLER_LAKE_BUCKET = var.lake_bucket },
    )
  }

  logging_config {
    log_format = "Text" # the app already writes one JSON object per line
    log_group  = aws_cloudwatch_log_group.lambda.name
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }

  depends_on = [aws_iam_role_policy.lambda, aws_cloudwatch_log_group.lambda]
}

# --- HTTP API ------------------------------------------------------------------------------------
# No CORS configuration. The browser calls /v1 on the site's own origin through CloudFront, so the
# Content Security Policy keeps connect-src 'self' and no cross-origin page can call the API from a
# browser.

resource "aws_apigatewayv2_api" "http" {
  name          = local.name
  protocol_type = "HTTP"
  description   = "Kessler Run verified leaderboard"
}

resource "aws_apigatewayv2_integration" "lambda" {
  api_id                 = aws_apigatewayv2_api.http.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.api.invoke_arn
  payload_format_version = "2.0"
  timeout_milliseconds   = 25000
}

# One catch-all route, plus the two write routes on their own so they get tighter throttles.
resource "aws_apigatewayv2_route" "v1" {
  for_each  = toset(["ANY /v1/{proxy+}", "POST /v1/runs", "POST /v1/sessions"])
  api_id    = aws_apigatewayv2_api.http.id
  route_key = each.value
  target    = "integrations/${aws_apigatewayv2_integration.lambda.id}"
}

resource "aws_apigatewayv2_stage" "default" {
  api_id      = aws_apigatewayv2_api.http.id
  name        = "$default"
  auto_deploy = true

  default_route_settings {
    throttling_burst_limit = var.throttle_burst
    throttling_rate_limit  = var.throttle_rate
  }

  route_settings {
    route_key              = "POST /v1/runs"
    throttling_burst_limit = 5
    throttling_rate_limit  = 2
  }

  route_settings {
    route_key              = "POST /v1/sessions"
    throttling_burst_limit = 10
    throttling_rate_limit  = 5
  }

  access_log_settings {
    destination_arn = aws_cloudwatch_log_group.access.arn
    format = jsonencode({
      requestId = "$context.requestId"
      time      = "$context.requestTime"
      method    = "$context.httpMethod"
      path      = "$context.path"
      route     = "$context.routeKey"
      status    = "$context.status"
      latencyMs = "$context.responseLatency"
      error     = "$context.integrationErrorMessage"
    })
  }

  depends_on = [aws_apigatewayv2_route.v1]
}

resource "aws_lambda_permission" "apigw" {
  statement_id  = "AllowHttpApiInvoke"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.api.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.http.execution_arn}/*/*"
}
