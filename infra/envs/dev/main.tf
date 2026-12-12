# The dev environment. Resources are added issue by issue:
#   #8  DynamoDB Events table (dynamodb.tf)
#   #9  Lambda (FastAPI via Mangum) + API Gateway HTTP API (lambda.tf)
#   #10 S3 + CloudFront for the frontend (frontend.tf)
#   accounts: Cognito (cognito.tf), Signups table, SES (ses.tf), reminder emails (reminders.tf)
#   reports: Reports table (dynamodb.tf), photos bucket (photos.tf), a photos/* CloudFront behaviour (frontend.tf)
#   #42 the site's own domain: certificate (domain.tf), CloudFront alias (frontend.tf)

data "aws_caller_identity" "current" {}

locals {
  name_prefix = "${var.project}-${var.environment}"
  account_id  = data.aws_caller_identity.current.account_id

  # The generated address always works. Once use_site_domain is on, the custom domain is the
  # site's address (email links, photo URLs), and both are allowed to call the API and sign in,
  # so links people shared before the switch keep working.
  cloudfront_url = "https://${aws_cloudfront_distribution.web.domain_name}"
  site_url       = var.use_site_domain ? "https://${var.site_domain}" : local.cloudfront_url
  site_origins   = distinct([local.site_url, local.cloudfront_url])
  # The deployed site may call the API from a browser, plus any extra origins (e.g. local dev).
  cors_allow_origins = concat(local.site_origins, var.cors_allow_origins)
}
