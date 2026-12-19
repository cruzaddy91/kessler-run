# Lake stack: gameplay events as Parquet in S3, queryable in Athena (ADR 0007).
#
#   API Lambda --PutRecord--> Firehose --JSON to Parquet (Glue schema)--> S3 --> Athena --> dbt
#
# Two ways in, one schema. Until the account is on a Paid Plan (Firehose is paid-only), the API writes
# newline-delimited JSON straight to S3 and Athena reads the `events_raw` table. After the upgrade,
# set enable_firehose and the API's stream, and Firehose writes Parquet that the `events` table reads.
#
# One table shape, `events` / `events_raw`, holds client events and verified runs, told apart by `kind`. The schema lives
# in analytics/schema/events_v1.json; a test keeps it equal to the Glue columns below and to the
# API's records. Apply this stack before infra/api, then pass its stream_arn to infra/api.

terraform {
  required_version = ">= 1.10"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.74.0"
    }
  }
  # Same bucket as the other stacks, passed at init so the account id stays out of the repo:
  # terraform init -backend-config="bucket=$(terraform -chdir=../bootstrap output -raw state_bucket)"
  backend "s3" {
    bucket       = "set-at-init"
    key          = "lake/terraform.tfstate"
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
      Stack     = "lake"
      ManagedBy = "terraform"
    }
  }
}

data "aws_caller_identity" "current" {}

locals {
  name     = "kessler-run-lake"
  bucket   = "${local.name}-${data.aws_caller_identity.current.account_id}"
  database = "kessler_run"
  table    = "events"

  # Keep this list identical to analytics/schema/events_v1.json. api/tests/test_lake_infra.py fails if not.
  events_columns = [
    { name = "event_id", type = "string" },
    { name = "schema_version", type = "int" },
    { name = "kind", type = "string" },
    { name = "occurred_ms", type = "bigint" },
    { name = "event_name", type = "string" },
    { name = "screen", type = "string" },
    { name = "mode", type = "string" },
    { name = "code", type = "string" },
    { name = "run_id", type = "string" },
    { name = "ranked", type = "boolean" },
    { name = "score", type = "int" },
    { name = "wave", type = "int" },
    { name = "ticks", type = "int" },
    { name = "thrust_ticks", type = "int" },
    { name = "fire_ticks", type = "int" },
    { name = "turn_ticks", type = "int" },
    { name = "replay_ms", type = "double" },
    { name = "bot_score", type = "int" },
  ]
}

# --- Storage -------------------------------------------------------------------------------------

resource "aws_s3_bucket" "lake" {
  bucket = local.bucket
}

resource "aws_s3_bucket_public_access_block" "lake" {
  bucket                  = aws_s3_bucket.lake.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_ownership_controls" "lake" {
  bucket = aws_s3_bucket.lake.id
  rule {
    object_ownership = "BucketOwnerEnforced"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "lake" {
  bucket = aws_s3_bucket.lake.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_s3_bucket_lifecycle_configuration" "lake" {
  bucket = aws_s3_bucket.lake.id

  rule {
    id     = "expire-events"
    status = "Enabled"
    filter {
      prefix = "events/"
    }
    expiration {
      days = var.raw_retention_days
    }
  }

  rule {
    id     = "expire-raw-events"
    status = "Enabled"
    filter {
      prefix = "events-raw/"
    }
    expiration {
      days = var.raw_retention_days
    }
  }

  rule {
    id     = "expire-athena-results"
    status = "Enabled"
    filter {
      prefix = "athena-results/"
    }
    expiration {
      days = 30
    }
  }

  rule {
    id     = "expire-delivery-errors"
    status = "Enabled"
    filter {
      prefix = "errors/"
    }
    expiration {
      days = 90
    }
  }

  rule {
    id     = "abort-incomplete-uploads"
    status = "Enabled"
    filter {}
    abort_incomplete_multipart_upload {
      days_after_initiation = 2
    }
  }
}

# Every request must use TLS.
data "aws_iam_policy_document" "bucket" {
  statement {
    sid       = "DenyInsecureTransport"
    effect    = "Deny"
    actions   = ["s3:*"]
    resources = [aws_s3_bucket.lake.arn, "${aws_s3_bucket.lake.arn}/*"]
    principals {
      type        = "*"
      identifiers = ["*"]
    }
    condition {
      test     = "Bool"
      variable = "aws:SecureTransport"
      values   = ["false"]
    }
  }
}

resource "aws_s3_bucket_policy" "lake" {
  bucket     = aws_s3_bucket.lake.id
  policy     = data.aws_iam_policy_document.bucket.json
  depends_on = [aws_s3_bucket_public_access_block.lake]
}

# --- Catalog -------------------------------------------------------------------------------------
# Partition projection: Athena computes the dt=YYYY-MM-DD partitions from the date range, so there is
# no crawler and no MSCK REPAIR, and a new day is queryable the moment Firehose writes it.

resource "aws_glue_catalog_database" "lake" {
  name        = local.database
  description = "Kessler Run gameplay events"
}

resource "aws_glue_catalog_table" "events" {
  name          = local.table
  database_name = aws_glue_catalog_database.lake.name
  table_type    = "EXTERNAL_TABLE"
  description   = "Client events and verified runs, schema version 1"

  parameters = {
    "classification"              = "parquet"
    "EXTERNAL"                    = "TRUE"
    "parquet.compression"         = "SNAPPY"
    "projection.enabled"          = "true"
    "projection.dt.type"          = "date"
    "projection.dt.format"        = "yyyy-MM-dd"
    "projection.dt.range"         = "${var.partition_start},NOW"
    "projection.dt.interval"      = "1"
    "projection.dt.interval.unit" = "DAYS"
    "storage.location.template"   = "s3://${aws_s3_bucket.lake.bucket}/events/dt=$${dt}/"
  }

  partition_keys {
    name = "dt"
    type = "string"
  }

  storage_descriptor {
    location      = "s3://${aws_s3_bucket.lake.bucket}/events/"
    input_format  = "org.apache.hadoop.hive.ql.io.parquet.MapredParquetInputFormat"
    output_format = "org.apache.hadoop.hive.ql.io.parquet.MapredParquetOutputFormat"

    ser_de_info {
      serialization_library = "org.apache.hadoop.hive.ql.io.parquet.serde.ParquetHiveSerDe"
    }

    dynamic "columns" {
      for_each = local.events_columns
      content {
        name = columns.value.name
        type = columns.value.type
      }
    }
  }
}

# The interim table: the same columns over newline-delimited JSON the API writes to events-raw/.
# Drop it, or keep it for history, once Firehose is live.
resource "aws_glue_catalog_table" "events_raw" {
  name          = "events_raw"
  database_name = aws_glue_catalog_database.lake.name
  table_type    = "EXTERNAL_TABLE"
  description   = "Client events and verified runs as JSON lines, written by the API directly (no Firehose)"

  parameters = {
    "classification"              = "json"
    "EXTERNAL"                    = "TRUE"
    "projection.enabled"          = "true"
    "projection.dt.type"          = "date"
    "projection.dt.format"        = "yyyy-MM-dd"
    "projection.dt.range"         = "${var.partition_start},NOW"
    "projection.dt.interval"      = "1"
    "projection.dt.interval.unit" = "DAYS"
    "storage.location.template"   = "s3://${aws_s3_bucket.lake.bucket}/events-raw/dt=$${dt}/"
  }

  partition_keys {
    name = "dt"
    type = "string"
  }

  storage_descriptor {
    location      = "s3://${aws_s3_bucket.lake.bucket}/events-raw/"
    input_format  = "org.apache.hadoop.mapred.TextInputFormat"
    output_format = "org.apache.hadoop.hive.ql.io.HiveIgnoreKeyTextOutputFormat"

    ser_de_info {
      serialization_library = "org.openx.data.jsonserde.JsonSerDe"
      parameters = {
        "ignore.malformed.json" = "true"
      }
    }

    dynamic "columns" {
      for_each = local.events_columns
      content {
        name = columns.value.name
        type = columns.value.type
      }
    }
  }
}

# --- Delivery ------------------------------------------------------------------------------------

resource "aws_cloudwatch_log_group" "firehose" {
  name              = "/aws/kinesisfirehose/${local.name}"
  retention_in_days = 14
}

resource "aws_cloudwatch_log_stream" "firehose" {
  name           = "S3Delivery"
  log_group_name = aws_cloudwatch_log_group.firehose.name
}

data "aws_iam_policy_document" "firehose_trust" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["firehose.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "sts:ExternalId"
      values   = [data.aws_caller_identity.current.account_id]
    }
  }
}

resource "aws_iam_role" "firehose" {
  name               = "${local.name}-firehose"
  assume_role_policy = data.aws_iam_policy_document.firehose_trust.json
}

# Least privilege. Write its own prefixes in the one bucket, read the one table's schema, write its
# own log stream.
data "aws_iam_policy_document" "firehose" {
  statement {
    sid = "Bucket"
    actions = [
      "s3:AbortMultipartUpload",
      "s3:GetBucketLocation",
      "s3:GetObject",
      "s3:ListBucket",
      "s3:ListBucketMultipartUploads",
      "s3:PutObject",
    ]
    resources = [aws_s3_bucket.lake.arn, "${aws_s3_bucket.lake.arn}/events/*", "${aws_s3_bucket.lake.arn}/errors/*"]
  }
  statement {
    sid     = "Schema"
    actions = ["glue:GetTable", "glue:GetTableVersion", "glue:GetTableVersions"]
    resources = [
      "arn:aws:glue:${var.region}:${data.aws_caller_identity.current.account_id}:catalog",
      aws_glue_catalog_database.lake.arn,
      aws_glue_catalog_table.events.arn,
    ]
  }
  statement {
    sid       = "Logs"
    actions   = ["logs:PutLogEvents"]
    resources = ["${aws_cloudwatch_log_group.firehose.arn}:log-stream:${aws_cloudwatch_log_stream.firehose.name}"]
  }
}

resource "aws_iam_role_policy" "firehose" {
  name   = "${local.name}-firehose"
  role   = aws_iam_role.firehose.id
  policy = data.aws_iam_policy_document.firehose.json
}

resource "aws_kinesis_firehose_delivery_stream" "events" {
  count       = var.enable_firehose ? 1 : 0
  name        = local.name
  destination = "extended_s3"

  server_side_encryption {
    enabled = true
  }

  extended_s3_configuration {
    role_arn            = aws_iam_role.firehose.arn
    bucket_arn          = aws_s3_bucket.lake.arn
    prefix              = "events/dt=!{timestamp:yyyy-MM-dd}/"
    error_output_prefix = "errors/!{firehose:error-output-type}/dt=!{timestamp:yyyy-MM-dd}/"
    buffering_size      = 64
    buffering_interval  = var.buffer_seconds
    # Parquet compresses itself (SNAPPY below), so the file is not wrapped a second time.
    compression_format = "UNCOMPRESSED"

    cloudwatch_logging_options {
      enabled         = true
      log_group_name  = aws_cloudwatch_log_group.firehose.name
      log_stream_name = aws_cloudwatch_log_stream.firehose.name
    }

    data_format_conversion_configuration {
      input_format_configuration {
        deserializer {
          open_x_json_ser_de {}
        }
      }
      output_format_configuration {
        serializer {
          parquet_ser_de {
            compression = "SNAPPY"
          }
        }
      }
      schema_configuration {
        role_arn      = aws_iam_role.firehose.arn
        database_name = aws_glue_catalog_database.lake.name
        table_name    = aws_glue_catalog_table.events.name
        region        = var.region
      }
    }
  }

  depends_on = [aws_iam_role_policy.firehose]
}

# --- Query ---------------------------------------------------------------------------------------
# A workgroup that enforces its own result location and a scan cap, so no query can quietly cost
# real money. dbt must run in this workgroup.

resource "aws_athena_workgroup" "lake" {
  name          = local.name
  force_destroy = false

  configuration {
    enforce_workgroup_configuration    = true
    publish_cloudwatch_metrics_enabled = false
    bytes_scanned_cutoff_per_query     = var.athena_scan_limit_bytes

    engine_version {
      selected_engine_version = "Athena engine version 3"
    }

    result_configuration {
      output_location = "s3://${aws_s3_bucket.lake.bucket}/athena-results/"
      encryption_configuration {
        encryption_option = "SSE_S3"
      }
    }
  }
}
