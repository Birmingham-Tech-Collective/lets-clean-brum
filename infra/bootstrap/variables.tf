variable "aws_region" {
  description = "Region for the state bucket and everything else (London)."
  type        = string
  default     = "eu-west-2"
}

variable "project" {
  description = "Short name used in resource names and tags."
  type        = string
  default     = "lets-clean-brum"
}

variable "budget_limit_usd" {
  description = "Monthly AWS spend that triggers the budget alert, in US dollars."
  type        = number
  default     = 5
}

variable "budget_alert_emails" {
  description = "Who gets the budget alert emails. AWS sends each address a confirmation link first."
  type        = list(string)

  validation {
    condition     = length(var.budget_alert_emails) > 0
    error_message = "Give at least one email address for budget alerts."
  }
}
