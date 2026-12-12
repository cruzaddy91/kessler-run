variable "region" {
  description = "AWS region for the API. CloudFront reaches it over HTTPS from every edge."
  type        = string
  default     = "us-east-1"
}

variable "lambda_zip" {
  description = "Path to the function zip from `make lambda-zip`. Used on the first apply; CI deploys later code."
  type        = string
  default     = "../../build/lambda/kessler-run-api.zip"
}

variable "memory_mb" {
  description = "Lambda memory. 1769 MB buys one full vCPU, which bounds the worst-case replay time."
  type        = number
  default     = 1769
}

variable "reserved_concurrency" {
  description = "Reserved concurrency for the function, a hard ceiling on parallel replays. -1 means unreserved, which new accounts with a low concurrency quota need."
  type        = number
  default     = -1
}

variable "throttle_burst" {
  description = "Default burst limit for API routes, in requests."
  type        = number
  default     = 20
}

variable "throttle_rate" {
  description = "Default steady-state limit for API routes, in requests per second."
  type        = number
  default     = 10
}

variable "lake_stream_arn" {
  description = "Firehose delivery stream ARN from infra/lake (output stream_arn). Empty turns the data lake off: the API sends nothing and keeps working."
  type        = string
  default     = ""

  validation {
    condition     = var.lake_stream_arn == "" || can(regex("^arn:aws:firehose:[a-z0-9-]+:[0-9]{12}:deliverystream/[A-Za-z0-9_.-]+$", var.lake_stream_arn))
    error_message = "lake_stream_arn must be empty or a Firehose delivery stream ARN."
  }
}

variable "lake_bucket" {
  description = "Lake S3 bucket from infra/lake (output bucket). The API writes JSON lines to its events-raw/ prefix. Used only while lake_stream_arn is empty. Empty turns this path off."
  type        = string
  default     = ""

  validation {
    condition     = var.lake_bucket == "" || can(regex("^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$", var.lake_bucket))
    error_message = "lake_bucket must be empty or a valid S3 bucket name."
  }
}
