output "stream_arn" {
  description = "Firehose delivery stream ARN. Pass it to infra/api as lake_stream_arn."
  value       = aws_kinesis_firehose_delivery_stream.events.arn
}

output "stream_name" {
  description = "Firehose delivery stream name."
  value       = aws_kinesis_firehose_delivery_stream.events.name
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
