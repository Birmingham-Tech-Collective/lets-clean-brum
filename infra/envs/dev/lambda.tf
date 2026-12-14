# The FastAPI backend on Lambda (wrapped by Mangum), behind an API Gateway HTTP API.
# HTTP APIs cost less than REST APIs and are all this app needs (Docs/spec.md § 6).

locals {
  function_name = "${local.name_prefix}-api"

  # Settings both functions (the API and the daily reminders) read; see backend/app/config.py.
  # No dependency cycle: CloudFront serves only the S3 buckets and doesn't reference the API, so
  # the site's address (SITE_URL) is known before either function is created.
  app_environment = {
    REPOSITORY_BACKEND       = "dynamodb"
    EVENTS_TABLE_NAME        = aws_dynamodb_table.events.name
    SIGNUPS_TABLE_NAME       = aws_dynamodb_table.signups.name
    REPORTS_TABLE_NAME       = aws_dynamodb_table.reports.name
    CONTRIBUTIONS_TABLE_NAME = aws_dynamodb_table.contributions.name
    AUTH_MODE                = "cognito"
    COGNITO_USER_POOL_ID     = aws_cognito_user_pool.main.id
    COGNITO_APP_CLIENT_ID    = aws_cognito_user_pool_client.web.id
    NOTIFIER                 = "ses"
    NOTIFY_FROM_EMAIL        = var.notify_from_email
    SITE_URL                 = local.site_url
    # false = guests count at once with no confirmation email (a stopgap while SES is in its sandbox).
    REQUIRE_GUEST_CONFIRMATION = tostring(var.require_guest_confirmation)
    # Explicit, though both default to false: in AWS the tables are Terraform's (no CreateTable
    # or DescribeTable calls, which the roles can't make anyway) and real data isn't seeded.
    AUTO_CREATE_TABLE = "false"
    SEED_SAMPLE_DATA  = "false"
  }
}

# Terraform creates the function with a stand-in; deploying the real code is a separate step
# (backend/scripts/package_lambda.sh, then the backend-deploy workflow or the AWS CLI).
data "archive_file" "placeholder" {
  type        = "zip"
  source_file = "${path.module}/placeholder/lambda_handler.py"
  output_path = "${path.module}/.terraform/placeholder-lambda.zip"
}

resource "aws_cloudwatch_log_group" "api" {
  name              = "/aws/lambda/${local.function_name}"
  retention_in_days = 14
}

data "aws_iam_policy_document" "lambda_assume" {
  statement {
    actions = ["sts:AssumeRole"]

    principals {
      type        = "Service"
      identifiers = ["lambda.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "api" {
  name               = "${local.function_name}-role"
  assume_role_policy = data.aws_iam_policy_document.lambda_assume.json
  # Made by infra/bootstrap: GitHub Actions may only create roles that carry it (see
  # bootstrap/github_actions.tf), so this role can never do more than the app needs.
  permissions_boundary = "arn:aws:iam::${local.account_id}:policy/${var.project}-app-role-boundary"
}

# Least privilege: exactly the DynamoDB calls the app makes, on the Events, Signups, Reports and
# Contributions tables only, report photos in the photos bucket (staged/ and photos/ only), deleting accounts from this user pool, sending email from the one verified address, and
# writing logs to its own log group. No dynamodb:* and no "*" resources.
data "aws_iam_policy_document" "api" {
  statement {
    sid = "EventsTable"
    actions = [
      "dynamodb:PutItem",
      "dynamodb:GetItem",
      "dynamodb:Scan",
      "dynamodb:UpdateItem",
      "dynamodb:DeleteItem",
    ]
    resources = [aws_dynamodb_table.events.arn]
  }

  statement {
    sid = "SignupsTable"
    actions = [
      "dynamodb:PutItem",
      "dynamodb:GetItem",
      "dynamodb:UpdateItem",
      "dynamodb:DeleteItem",
      "dynamodb:Query",
      "dynamodb:BatchWriteItem",
    ]
    resources = [aws_dynamodb_table.signups.arn, "${aws_dynamodb_table.signups.arn}/index/*"]
  }

  # The calls dynamodb_report_repository.py makes: get/put/update/delete by report_id, a scan for
  # the list, and a query on the by_reporter index. The daily upload counters are UpdateItems.
  statement {
    sid = "ReportsTable"
    actions = [
      "dynamodb:PutItem",
      "dynamodb:GetItem",
      "dynamodb:Scan",
      "dynamodb:UpdateItem",
      "dynamodb:DeleteItem",
      "dynamodb:Query",
    ]
    resources = [aws_dynamodb_table.reports.arn, "${aws_dynamodb_table.reports.arn}/index/*"]
  }

  # The calls dynamodb_contribution_repository.py makes: put a credit, query a person's credits
  # (or the by_item index, to find who to take one back from) and delete them in batches.
  statement {
    sid = "ContributionsTable"
    actions = [
      "dynamodb:PutItem",
      "dynamodb:Query",
      "dynamodb:BatchWriteItem",
    ]
    resources = [
      aws_dynamodb_table.contributions.arn,
      "${aws_dynamodb_table.contributions.arn}/index/*",
    ]
  }

  # Photos (backend/app/infrastructure/photo_storage.py): an upload is staged/<id>.jpg, and
  # saving a report copies it to photos/<report>/<id>.jpg (CopyObject needs read on the source and
  # write on the destination) and deletes the staged copy. HeadObject (a staged photo's owner)
  # needs GetObject. No access to anything else in the bucket.
  statement {
    sid     = "ReportPhotos"
    actions = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"]
    resources = [
      "${aws_s3_bucket.photos.arn}/staged/*",
      "${aws_s3_bucket.photos.arn}/photos/*",
    ]
  }

  # Without s3:ListBucket, S3 answers a request for a key that doesn't exist with 403 AccessDenied
  # instead of 404, and the adapter only treats 404 as "missing" (an expired, used or deleted
  # staged photo would become a 500). No s3:prefix condition: HeadObject and CopyObject carry no
  # prefix, so a condition would fail and S3 would still say 403. This lets the role list keys,
  # but it can only read, write and delete under staged/ and photos/ (above).
  statement {
    sid       = "ReportPhotosBucket"
    actions   = ["s3:ListBucket"]
    resources = [aws_s3_bucket.photos.arn]
  }

  # Account deletion finds sign-ups by account id with a filtered scan (rare, small table). Scan
  # is on the table itself, not its indexes.
  statement {
    sid       = "SignupsScan"
    actions   = ["dynamodb:Scan"]
    resources = [aws_dynamodb_table.signups.arn]
  }

  # "Delete my account" removes the person's sign-in too. Only this call, only on this pool.
  statement {
    sid       = "DeleteAccounts"
    actions   = ["cognito-idp:AdminDeleteUser"]
    resources = [aws_cognito_user_pool.main.arn]
  }

  statement {
    sid       = "SendEmail"
    actions   = ["ses:SendEmail"]
    resources = [aws_sesv2_email_identity.notify.arn]

    condition {
      test     = "StringEquals"
      variable = "ses:FromAddress"
      values   = [var.notify_from_email]
    }
  }

  statement {
    sid       = "Logs"
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents"]
    resources = ["${aws_cloudwatch_log_group.api.arn}:*"]
  }
}

resource "aws_iam_role_policy" "api" {
  name   = "tables-email-and-logs"
  role   = aws_iam_role.api.id
  policy = data.aws_iam_policy_document.api.json
}

resource "aws_lambda_function" "api" {
  function_name = local.function_name
  role          = aws_iam_role.api.arn
  runtime       = "python3.12"
  architectures = ["arm64"] # Graviton: about 20% cheaper than x86 for the same work
  handler       = "lambda_handler.handler"
  # 1024 MB because resizing a photo with Pillow peaks at about 400 MB (measured on the largest
  # upload the API accepts); Lambda also gives more CPU with more memory, so it finishes sooner.
  memory_size = 1024
  timeout     = 29 # API Gateway's own limit is 30s

  filename         = data.archive_file.placeholder.output_path
  source_code_hash = data.archive_file.placeholder.output_base64sha256

  environment {
    variables = merge(local.app_environment, {
      CORS_ALLOW_ORIGINS = join(",", local.cors_allow_origins)
      PHOTO_STORAGE      = "s3"
      PHOTOS_BUCKET      = aws_s3_bucket.photos.bucket
      # A photo's address is this plus its key (photos/<report>/<id>.jpg); CloudFront's photos/*
      # behaviour serves it from the bucket.
      PHOTO_BASE_URL = "${local.site_url}/"
      # Suggestions for the meeting point box. Only this function gets the key (not the reminders
      # one). With no key, place search is off and the box is plain text.
      PLACE_SEARCH          = var.google_places_api_key != "" ? "google" : "none"
      GOOGLE_PLACES_API_KEY = var.google_places_api_key
    })
  }

  logging_config {
    log_format = "Text"
    log_group  = aws_cloudwatch_log_group.api.name
  }

  # Code is deployed outside Terraform (see above), so don't put the stand-in back on every apply.
  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }

  depends_on = [aws_iam_role_policy.api]
}

resource "aws_apigatewayv2_api" "http" {
  name          = "${local.name_prefix}-http-api"
  protocol_type = "HTTP"

  # API Gateway answers CORS preflights itself, so they never reach (or bill) the Lambda.
  cors_configuration {
    allow_origins = local.cors_allow_origins
    allow_methods = ["GET", "POST", "PATCH", "DELETE", "OPTIONS"]
    # API Gateway answers preflights and replaces the app's CORS headers, so this list is what
    # browsers may send. Add a header here if the frontend starts sending one. (authorization
    # carries the signed-in user's token.)
    # (content-type covers the multipart/form-data photo upload, whose boundary the browser sets.)
    allow_headers = ["content-type", "accept", "authorization"]
    max_age       = 3600
  }
}

resource "aws_apigatewayv2_integration" "lambda" {
  api_id                 = aws_apigatewayv2_api.http.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.api.invoke_arn
  payload_format_version = "2.0"
}

# One catch-all route: FastAPI does the routing, including /docs and /openapi.json.
resource "aws_apigatewayv2_route" "default" {
  api_id    = aws_apigatewayv2_api.http.id
  route_key = "$default"
  target    = "integrations/${aws_apigatewayv2_integration.lambda.id}"
}

resource "aws_apigatewayv2_stage" "default" {
  api_id      = aws_apigatewayv2_api.http.id
  name        = "$default"
  auto_deploy = true

  # Guests can sign up without an account, so cap the request rate to limit abuse and surprise bills.
  default_route_settings {
    throttling_burst_limit = var.api_throttle_burst
    throttling_rate_limit  = var.api_throttle_rate
  }
}

resource "aws_lambda_permission" "api_gateway" {
  statement_id  = "AllowHttpApiInvoke"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.api.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.http.execution_arn}/*/*"
}
