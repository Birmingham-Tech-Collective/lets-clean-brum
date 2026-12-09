output "state_bucket_name" {
  description = "Pass to each environment: terraform init -backend-config=\"bucket=<this>\"."
  value       = aws_s3_bucket.state.bucket
}

output "aws_region" {
  value = var.aws_region
}

output "budget_name" {
  value = aws_budgets_budget.monthly.name
}
