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
