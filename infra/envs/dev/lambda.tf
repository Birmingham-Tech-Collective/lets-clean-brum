# The FastAPI backend on Lambda (wrapped by Mangum), behind an API Gateway HTTP API.
# HTTP APIs cost less than REST APIs and are all this app needs (Docs/spec.md § 6).

locals {
  function_name = "${local.name_prefix}-api"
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

# Least privilege: exactly the DynamoDB calls the app makes, on the Events table only, and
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
    sid       = "Logs"
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents"]
    resources = ["${aws_cloudwatch_log_group.api.arn}:*"]
  }
}

resource "aws_iam_role_policy" "api" {
  name   = "events-table-and-logs"
  role   = aws_iam_role.api.id
  policy = data.aws_iam_policy_document.api.json
}

resource "aws_lambda_function" "api" {
  function_name = local.function_name
  role          = aws_iam_role.api.arn
  runtime       = "python3.12"
  architectures = ["arm64"] # Graviton: about 20% cheaper than x86 for the same work
  handler       = "lambda_handler.handler"
  memory_size   = 512
  timeout       = 10

  filename         = data.archive_file.placeholder.output_path
  source_code_hash = data.archive_file.placeholder.output_base64sha256

  environment {
    variables = {
      REPOSITORY_BACKEND = "dynamodb"
      EVENTS_TABLE_NAME  = aws_dynamodb_table.events.name
      CORS_ALLOW_ORIGINS = join(",", local.cors_allow_origins)
      # Explicit, though both default to false: in AWS the table is Terraform's (no CreateTable
      # or DescribeTable calls, which the role can't make anyway) and real data isn't seeded.
      AUTO_CREATE_TABLE = "false"
      SEED_SAMPLE_DATA  = "false"
    }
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
    # browsers may send. Add a header here if the frontend starts sending one (e.g. authorization).
    allow_headers = ["content-type", "accept"]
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

  # There's no login in v1, so cap the request rate to limit abuse and surprise bills.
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
