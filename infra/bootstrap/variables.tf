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

variable "github_repository" {
  description = "owner/name of the GitHub repository whose workflows may deploy to this account."
  type        = string
  default     = "Birmingham-Tech-Collective/lets-clean-brum"
}

variable "github_oidc_subject_prefix" {
  description = <<-EOT
    How GitHub names this repository in its OIDC tokens' `sub` claim, up to the colon before the
    branch or event. This repository uses immutable subjects, which carry the owner's and the
    repository's numeric IDs, so a renamed or re-created repository with the same name can't
    assume the roles. Read it with:
      gh api repos/<owner>/<name>/actions/oidc/customization/sub --jq .sub_claim_prefix
    With immutable subjects off it prints "repo:<owner>/<name>"; use whichever it prints.
    Renaming the repository or its owner changes it: update this and re-apply, or CI can't sign in.
  EOT
  type        = string
  default     = "repo:Birmingham-Tech-Collective@282366098/lets-clean-brum@1367287576"

  validation {
    condition     = startswith(var.github_oidc_subject_prefix, "repo:") && !strcontains(var.github_oidc_subject_prefix, "*") && !strcontains(var.github_oidc_subject_prefix, "?")
    error_message = "Start with \"repo:\" and don't use wildcards (* or ?)."
  }
}

variable "create_github_oidc_provider" {
  description = "Create GitHub's OIDC identity provider. Set false if the account already has one."
  type        = bool
  default     = true
}

variable "ci_environments" {
  description = "Environments (infra/envs/<name>) whose resources GitHub Actions may manage."
  type        = list(string)
  default     = ["dev"]
}

variable "notify_from_email" {
  description = "The sender address of the app's notification emails (the same value as envs/dev's notify_from_email). When set, the permissions boundary only lets app roles send email from this address. Empty leaves ses:SendEmail open to any SES identity in the account (the envs/dev role policies still narrow it)."
  type        = string
  default     = ""
}
