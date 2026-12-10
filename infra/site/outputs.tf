output "bucket" {
  description = "Bucket the deploy script syncs web/dist into."
  value       = aws_s3_bucket.site.bucket
}

output "distribution_id" {
  description = "CloudFront distribution to invalidate after a deploy."
  value       = aws_cloudfront_distribution.site.id
}

output "url" {
  description = "Public URL of the game."
  value       = "https://${aws_cloudfront_distribution.site.domain_name}"
}
