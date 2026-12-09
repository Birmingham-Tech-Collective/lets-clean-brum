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
