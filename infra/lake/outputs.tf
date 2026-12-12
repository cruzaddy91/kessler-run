output "stream_arn" {
  description = "Firehose delivery stream ARN, or empty while enable_firehose is false. Pass it to infra/api as lake_stream_arn."
  value       = try(aws_kinesis_firehose_delivery_stream.events[0].arn, "")
}

output "stream_name" {
  description = "Firehose delivery stream name, or empty while enable_firehose is false."
  value       = try(aws_kinesis_firehose_delivery_stream.events[0].name, "")
}

output "events_table" {
  description = "Glue table dbt reads: events_raw (JSON, no Firehose) or events (Parquet, Firehose)."
  value       = var.enable_firehose ? aws_glue_catalog_table.events.name : aws_glue_catalog_table.events_raw.name
}

output "bucket" {
  description = "S3 bucket holding Parquet files, errors, and Athena results."
  value       = aws_s3_bucket.lake.bucket
}

output "database" {
  description = "Glue database dbt and Athena read."
  value       = aws_glue_catalog_database.lake.name
}

output "workgroup" {
  description = "Athena workgroup with the scan cap. dbt must use it."
  value       = aws_athena_workgroup.lake.name
}

output "results_location" {
  description = "Athena query results prefix, for the dbt profile's s3_staging_dir."
  value       = "s3://${aws_s3_bucket.lake.bucket}/athena-results/"
}
