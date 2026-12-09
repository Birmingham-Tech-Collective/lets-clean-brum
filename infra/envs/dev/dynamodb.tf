# The Events table (Docs/spec.md § 4): partition key event_id, on-demand billing.
# On-demand means no charge when idle, and the free tier covers community-scale traffic.

resource "aws_dynamodb_table" "events" {
  name         = "${local.name_prefix}-events"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "event_id"

  attribute {
    name = "event_id"
    type = "S"
  }

  # Encryption at rest with an AWS-owned key is always on and free; no KMS key to pay for.
  server_side_encryption {
    enabled = false
  }

  # Continuous backups cost extra, so they're off by default. Turn on for real organiser data.
  point_in_time_recovery {
    enabled = var.events_point_in_time_recovery
  }

  deletion_protection_enabled = var.events_deletion_protection
}
