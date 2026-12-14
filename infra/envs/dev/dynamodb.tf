# The Events table (Docs/spec.md § 4): partition key event_id, on-demand billing.
# On-demand means paying per request with no charge when idle: well under a penny a month at
# community scale. (The free tier's 25 read/write units only apply to provisioned capacity; its
# 25 GB of storage applies to both.)

resource "aws_dynamodb_table" "events" {
  name         = "${local.name_prefix}-events"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "event_id"

  attribute {
    name = "event_id"
    type = "S"
  }

  # No server_side_encryption block on purpose: DynamoDB always encrypts at rest, and without the
  # block it uses an AWS-owned key, which is free. Setting `enabled = true` would switch to a KMS
  # key and add KMS charges for no benefit here.

  # Continuous backups (restore to any second in the last 35 days). Priced per GB stored, so at
  # this size it's a fraction of a penny a month, and envs/dev holds the real organisers' events.
  point_in_time_recovery {
    enabled = var.events_point_in_time_recovery
  }

  deletion_protection_enabled = var.events_deletion_protection
}

# The Signups table: one item per person signed up to a clean-up. Partition key event_id and sort
# key signup_id, so one query lists an event's sign-ups. Two indexes answer the other questions
# the backend asks (backend/app/infrastructure/dynamodb_signup_repository.py): a person's
# sign-ups by email (by_email), and unsubscribe links (by_token). Both project every attribute,
# because the backend turns what it reads straight back into a sign-up. On-demand, so the
# indexes cost nothing when idle either.
resource "aws_dynamodb_table" "signups" {
  name         = "${local.name_prefix}-signups"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "event_id"
  range_key    = "signup_id"

  attribute {
    name = "event_id"
    type = "S"
  }

  attribute {
    name = "signup_id"
    type = "S"
  }

  attribute {
    name = "email"
    type = "S"
  }

  attribute {
    name = "unsubscribe_token"
    type = "S"
  }

  global_secondary_index {
    name            = "by_email"
    hash_key        = "email"
    projection_type = "ALL"
  }

  global_secondary_index {
    name            = "by_token"
    hash_key        = "unsubscribe_token"
    projection_type = "ALL"
  }

  # Sign-ups that were never confirmed carry an expires_at (epoch seconds); DynamoDB deletes them
  # for free some time after it passes.
  ttl {
    attribute_name = "expires_at"
    enabled        = true
  }

  # As for the Events table: no server_side_encryption block, so the free AWS-owned key is used.

  point_in_time_recovery {
    enabled = var.signups_point_in_time_recovery
  }

  deletion_protection_enabled = var.signups_deletion_protection
}

# The Reports table: one item per littered-area report (partition key report_id). The by_reporter
# index (reporter_id, newest first) answers "my reports" and the per-person daily limit exactly as
# backend/app/infrastructure/dynamodb.py (ensure_table) creates it locally, and projects every
# attribute because the backend turns what it reads straight back into a report. Anonymising a
# report removes reporter_id, which drops it from the index. The table also holds the daily
# upload counters (`quota#<user>#<day>` items): they carry expires_at, so the time-to-live below
# tidies them up (the counters are correct without it, as the date is part of the key).
resource "aws_dynamodb_table" "reports" {
  name         = "${local.name_prefix}-reports"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "report_id"

  attribute {
    name = "report_id"
    type = "S"
  }

  attribute {
    name = "reporter_id"
    type = "S"
  }

  attribute {
    name = "created_at"
    type = "S"
  }

  global_secondary_index {
    name            = "by_reporter"
    hash_key        = "reporter_id"
    range_key       = "created_at"
    projection_type = "ALL"
  }

  ttl {
    attribute_name = "expires_at"
    enabled        = true
  }

  # As for the Events table: no server_side_encryption block, so the free AWS-owned key is used.

  point_in_time_recovery {
    enabled = var.reports_point_in_time_recovery
  }

  deletion_protection_enabled = var.reports_deletion_protection
}

# The Contributions table: the credits towards each person's badges (Docs/spec.md, Flow G). One
# item per person per clean-up or report they get credit for: partition key user_id, so one query
# counts someone's badges, and sort key item (`event#<id>` or `report#<id>`). Sign-ups are deleted
# 30 days after a clean-up, so these are the only lasting record of who took part. The by_item
# index finds everyone credited for one clean-up or report, to take the credits back when it is
# undone or deleted; it needs only the keys, so it projects nothing else (KEYS_ONLY), exactly as
# backend/app/infrastructure/dynamodb.py (ensure_table) creates it locally.
resource "aws_dynamodb_table" "contributions" {
  name         = "${local.name_prefix}-contributions"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "user_id"
  range_key    = "item"

  attribute {
    name = "user_id"
    type = "S"
  }

  attribute {
    name = "item"
    type = "S"
  }

  global_secondary_index {
    name            = "by_item"
    hash_key        = "item"
    projection_type = "KEYS_ONLY"
  }

  # As for the Events table: no server_side_encryption block, so the free AWS-owned key is used.

  point_in_time_recovery {
    enabled = var.contributions_point_in_time_recovery
  }

  deletion_protection_enabled = var.contributions_deletion_protection
}
