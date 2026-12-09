variable "aws_region" {
  description = "Region for the app (London)."
  type        = string
  default     = "eu-west-2"
}

variable "project" {
  description = "Short name used in resource names and tags."
  type        = string
  default     = "lets-clean-brum"
}

variable "environment" {
  description = "Environment name, used in resource names."
  type        = string
  default     = "dev"
}

variable "events_point_in_time_recovery" {
  description = "Continuous backups for the Events table (priced per GB: pennies at most at this size)."
  type        = bool
  default     = true
}

variable "events_deletion_protection" {
  description = "Stop the Events table being deleted by accident. Set false to tear the table down."
  type        = bool
  default     = true
}
