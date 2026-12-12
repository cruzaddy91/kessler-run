variable "region" {
  description = "AWS region for the lake. Keep it equal to the API's region so Firehose and Lambda stay local."
  type        = string
  default     = "us-east-1"
}

variable "partition_start" {
  description = "First day Athena looks for data. Partition projection scans from here to today, so keep it close to launch."
  type        = string
  default     = "2026-12-11"
}

variable "buffer_seconds" {
  description = "How long Firehose holds records before writing a Parquet file. Longer means fewer, larger files."
  type        = number
  default     = 300
}

variable "athena_scan_limit_bytes" {
  description = "Hard cap on bytes one Athena query may scan (minimum 10 MB). A runaway query is cancelled, not billed."
  type        = number
  default     = 104857600
}

variable "raw_retention_days" {
  description = "Days to keep lake files before S3 expires them."
  type        = number
  default     = 400
}

variable "enable_firehose" {
  description = "Create the Firehose delivery stream. It needs a Paid Plan account (the Free Plan refuses it with SubscriptionRequiredException). Leave false until then: the API writes JSON straight to S3 and Athena reads the events_raw table."
  type        = bool
  default     = false
}
