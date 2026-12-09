output "name_prefix" {
  description = "Prefix used for this environment's resource names."
  value       = local.name_prefix
}

output "events_table_name" {
  description = "Set as EVENTS_TABLE_NAME on the backend (the Lambda gets it automatically in #9)."
  value       = aws_dynamodb_table.events.name
}

output "events_table_arn" {
  description = "For IAM policies that grant access to just this table."
  value       = aws_dynamodb_table.events.arn
}

output "api_url" {
  description = "The API's public URL. The frontend is built with VITE_API_BASE_URL set to this."
  value       = aws_apigatewayv2_stage.default.invoke_url
}

output "lambda_function_name" {
  description = "Used by the backend-deploy workflow to update the code."
  value       = aws_lambda_function.api.function_name
}

output "site_url" {
  description = "The app's public address."
  value       = local.site_url
}

output "web_bucket_name" {
  description = "Where the frontend build is uploaded (frontend/scripts/deploy.sh)."
  value       = aws_s3_bucket.web.bucket
}

output "cloudfront_distribution_id" {
  description = "Used to invalidate CloudFront's cache after an upload."
  value       = aws_cloudfront_distribution.web.id
}
