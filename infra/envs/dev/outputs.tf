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

output "cloudfront_url" {
  description = "The generated *.cloudfront.net address. It keeps working after the switch to site_domain."
  value       = local.cloudfront_url
}

output "site_domain_certificate_status" {
  description = "The site_domain certificate's status: PENDING_VALIDATION until the certificate-check record is found, then ISSUED (time to set use_site_domain). Null without site_domain."
  value       = var.site_domain == "" ? null : aws_acm_certificate.site[0].status
}

output "site_domain_dns_records" {
  description = "The DNS records to add for site_domain, wherever the domain's DNS is managed. Names end in a dot: most DNS providers want just the part before the domain (e.g. letscleanbrum)."
  value = var.site_domain == "" ? [] : concat(
    [for o in aws_acm_certificate.site[0].domain_validation_options : {
      purpose = "Certificate check: lets AWS issue the certificate and renew it each year. Leave it in place."
      type    = o.resource_record_type
      name    = o.resource_record_name
      value   = o.resource_record_value
    }],
    [{
      purpose = "The site: points the domain at CloudFront."
      type    = "CNAME"
      name    = "${var.site_domain}."
      value   = "${aws_cloudfront_distribution.web.domain_name}."
    }],
  )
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

output "contributions_table_name" {
  description = "The badge credits table (CONTRIBUTIONS_TABLE_NAME), for the one-off backfill in Docs/operations.md."
  value       = aws_dynamodb_table.contributions.name
}

output "photos_bucket_name" {
  description = "Where report photos live (PHOTOS_BUCKET on the backend). Moderators can remove a photo with aws s3 rm; see infra/README.md."
  value       = aws_s3_bucket.photos.bucket
}
