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

output "reminders_function_name" {
  description = "The morning reminders function. Used by the backend-deploy workflow to update its code."
  value       = aws_lambda_function.reminders.function_name
}

output "signups_table_name" {
  description = "Set as SIGNUPS_TABLE_NAME on the backend (the Lambda functions get it automatically)."
  value       = aws_dynamodb_table.signups.name
}

output "cognito_user_pool_id" {
  description = "The user pool's ID. Add moderators with: aws cognito-idp admin-add-user-to-group."
  value       = aws_cognito_user_pool.main.id
}

output "cognito_app_client_id" {
  description = "The frontend's app client ID: the COGNITO_CLIENT_ID repository variable / VITE_COGNITO_CLIENT_ID."
  value       = aws_cognito_user_pool_client.web.id
}

output "cognito_domain" {
  description = "The sign-in page's hostname: the COGNITO_DOMAIN repository variable / VITE_COGNITO_DOMAIN, and Google's redirect URI is https://<this>/oauth2/idpresponse."
  value       = local.cognito_domain
}

output "reports_table_name" {
  description = "Set as REPORTS_TABLE_NAME on the backend (the Lambda functions get it automatically)."
  value       = aws_dynamodb_table.reports.name
}

output "photos_bucket_name" {
  description = "Where report photos live (PHOTOS_BUCKET on the backend). Moderators can remove a photo with aws s3 rm; see infra/README.md."
  value       = aws_s3_bucket.photos.bucket
}
