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

output "github_actions_role_arn" {
  description = "The apply role (main only). Set as the AWS_ROLE_ARN repository variable in GitHub (Settings → Secrets and variables → Actions → Variables)."
  value       = aws_iam_role.github_actions.arn
}

output "github_actions_plan_role_arn" {
  description = "The read-only plan role (pull requests). Set as the AWS_PLAN_ROLE_ARN repository variable in GitHub."
  value       = aws_iam_role.github_actions_plan.arn
}

output "app_role_boundary_arn" {
  description = "Permissions boundary that roles created by the environments' Terraform must carry."
  value       = aws_iam_policy.app_role_boundary.arn
}
