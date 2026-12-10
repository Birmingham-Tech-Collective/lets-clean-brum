# The morning reminder emails: a second Lambda function running the same code as the API with a
# different handler, started every day at 07:00 UK time by EventBridge Scheduler. (Scheduler's
# free tier is 14 million invocations a month; this uses about 30.)

locals {
  reminders_function_name = "${local.name_prefix}-reminders"
}

resource "aws_cloudwatch_log_group" "reminders" {
  name              = "/aws/lambda/${local.reminders_function_name}"
  retention_in_days = 14
}

resource "aws_iam_role" "reminders" {
  name                 = "${local.reminders_function_name}-role"
  assume_role_policy   = data.aws_iam_policy_document.lambda_assume.json
  permissions_boundary = "arn:aws:iam::${local.account_id}:policy/${var.project}-app-role-boundary"
}

# Only what sending reminders needs: read the events, list an event's sign-ups and mark each as
# reminded, send email, and write logs.
data "aws_iam_policy_document" "reminders" {
  statement {
    sid       = "EventsTableRead"
    actions   = ["dynamodb:Scan", "dynamodb:GetItem"]
    resources = [aws_dynamodb_table.events.arn]
  }

  statement {
    sid       = "SignupsTable"
    actions   = ["dynamodb:Query", "dynamodb:UpdateItem"]
    resources = [aws_dynamodb_table.signups.arn]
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
    resources = ["${aws_cloudwatch_log_group.reminders.arn}:*"]
  }
}

resource "aws_iam_role_policy" "reminders" {
  name   = "reminders-tables-email-and-logs"
  role   = aws_iam_role.reminders.id
  policy = data.aws_iam_policy_document.reminders.json
}

# Same stand-in and deploy flow as the API function (see lambda.tf).
resource "aws_lambda_function" "reminders" {
  function_name = local.reminders_function_name
  role          = aws_iam_role.reminders.arn
  runtime       = "python3.12"
  architectures = ["arm64"]
  handler       = "lambda_handler.reminders_handler"
  memory_size   = 512
  timeout       = 120

  filename         = data.archive_file.placeholder.output_path
  source_code_hash = data.archive_file.placeholder.output_base64sha256

  environment {
    variables = local.app_environment
  }

  logging_config {
    log_format = "Text"
    log_group  = aws_cloudwatch_log_group.reminders.name
  }

  lifecycle {
    ignore_changes = [filename, source_code_hash]
  }

  depends_on = [aws_iam_role_policy.reminders]
}

# EventBridge Scheduler assumes this role to start the function; it can do nothing else.
data "aws_iam_policy_document" "scheduler_assume" {
  statement {
    actions = ["sts:AssumeRole"]

    principals {
      type        = "Service"
      identifiers = ["scheduler.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "scheduler" {
  name                 = "${local.reminders_function_name}-scheduler-role"
  assume_role_policy   = data.aws_iam_policy_document.scheduler_assume.json
  permissions_boundary = "arn:aws:iam::${local.account_id}:policy/${var.project}-app-role-boundary"
}

data "aws_iam_policy_document" "scheduler" {
  statement {
    sid       = "InvokeReminders"
    actions   = ["lambda:InvokeFunction"]
    resources = [aws_lambda_function.reminders.arn]
  }
}

resource "aws_iam_role_policy" "scheduler" {
  name   = "invoke-reminders"
  role   = aws_iam_role.scheduler.id
  policy = data.aws_iam_policy_document.scheduler.json
}

resource "aws_scheduler_schedule" "reminders" {
  name        = local.reminders_function_name
  description = "Email everyone signed up to a clean-up that happens today"

  # 07:00 in London, whether it's GMT or BST.
  schedule_expression          = "cron(0 7 * * ? *)"
  schedule_expression_timezone = "Europe/London"

  flexible_time_window {
    mode = "OFF"
  }

  target {
    arn      = aws_lambda_function.reminders.arn
    role_arn = aws_iam_role.scheduler.arn

    retry_policy {
      maximum_retry_attempts       = 2
      maximum_event_age_in_seconds = 3600
    }
  }

  depends_on = [aws_iam_role_policy.scheduler]
}
