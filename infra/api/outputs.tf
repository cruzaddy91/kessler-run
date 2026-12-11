output "api_endpoint" {
  description = "Invoke URL of the HTTP API. Players reach it through CloudFront at /v1, not here."
  value       = aws_apigatewayv2_api.http.api_endpoint
}

output "api_domain" {
  description = "Host name of the HTTP API, the CloudFront origin the site stack reads from remote state."
  value       = replace(aws_apigatewayv2_api.http.api_endpoint, "https://", "")
}

output "function_name" {
  description = "Lambda function CI updates with new code."
  value       = aws_lambda_function.api.function_name
}

output "table_name" {
  description = "DynamoDB table holding sessions and runs."
  value       = aws_dynamodb_table.main.name
}
