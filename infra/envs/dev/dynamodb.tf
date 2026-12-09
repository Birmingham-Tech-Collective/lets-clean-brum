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
