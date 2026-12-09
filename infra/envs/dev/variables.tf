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

variable "cors_allow_origins" {
  description = "Extra origins allowed to call the API from a browser, besides the CloudFront site."
  type        = list(string)
  default     = ["http://localhost:5173"]
}

variable "api_throttle_rate" {
  description = "Steady-state requests per second the API accepts."
  type        = number
  default     = 10
}

variable "api_throttle_burst" {
  description = "Short bursts of requests the API accepts above the steady rate."
  type        = number
  default     = 20
}
