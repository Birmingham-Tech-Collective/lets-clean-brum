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
