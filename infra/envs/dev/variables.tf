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

variable "notify_from_email" {
  description = "The address notification emails are sent from. SES must verify it (a link is emailed to it when this is first applied). No default: use an address you can read, e.g. a shared inbox."
  type        = string

  validation {
    condition     = can(regex("^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$", var.notify_from_email))
    error_message = "notify_from_email must be an email address, e.g. hello@example.org."
  }
}

variable "google_places_api_key" {
  description = "A Google Cloud API key for the Places API (New), which suggests places as people type a clean-up's meeting point. Empty (the default) switches suggestions off: the box is plain text. Never put it in a file: supply it as TF_VAR_google_places_api_key (in GitHub Actions, the GOOGLE_PLACES_API_KEY secret). See \"Place search\" in infra/README.md."
  type        = string
  default     = ""
  sensitive   = true
}

variable "require_guest_confirmation" {
  description = "Guests must click a link emailed to them before their sign-up counts. Set false only while SES is in its sandbox and can't email the public: guests then count at once and are sent nothing, and nobody has proved the address is theirs. Turn it back on (true) once SES has production access."
  type        = bool
  default     = true
}

variable "signups_point_in_time_recovery" {
  description = "Continuous backups for the Signups table."
  type        = bool
  default     = true
}

variable "signups_deletion_protection" {
  description = "Stop the Signups table being deleted by accident. Set false to tear the table down."
  type        = bool
  default     = true
}

variable "cognito_domain_prefix" {
  description = "Prefix of the sign-in page's address, <prefix>.auth.<region>.amazoncognito.com. Must be unique across AWS and can't contain \"aws\", \"amazon\" or \"cognito\". Defaults to the project and environment name."
  type        = string
  default     = null
}

variable "cognito_deletion_protection" {
  description = "Stop the user pool (and so every account) being deleted by accident. Set false to tear it down."
  type        = bool
  default     = true
}

variable "google_client_id" {
  description = "OAuth client ID from the Google Cloud console, to offer \"Continue with Google\". Leave empty to run without Google sign-in (see infra/README.md)."
  type        = string
  default     = ""
}

variable "google_client_secret" {
  description = "OAuth client secret from the Google Cloud console. Never put it in a file: supply it as TF_VAR_google_client_secret (in GitHub Actions, the GOOGLE_CLIENT_SECRET secret)."
  type        = string
  default     = ""
  sensitive   = true

  validation {
    condition     = var.google_client_id == "" || var.google_client_secret != ""
    error_message = "google_client_secret is required when google_client_id is set. Supply it as TF_VAR_google_client_secret."
  }
}

variable "cognito_extra_callback_origins" {
  description = "Extra origins that may sign in through Cognito besides the CloudFront site, e.g. [\"http://localhost:5173\"]. Local development uses fake dev sign-in by default, so you only need this to try real Cognito from a local frontend."
  type        = list(string)
  default     = []
}

variable "reports_point_in_time_recovery" {
  description = "Continuous backups for the Reports table."
  type        = bool
  default     = true
}

variable "reports_deletion_protection" {
  description = "Stop the Reports table being deleted by accident. Set false to tear the table down."
  type        = bool
  default     = true
}

variable "contributions_point_in_time_recovery" {
  description = "Continuous backups for the Contributions table (the badge credits)."
  type        = bool
  default     = true
}

variable "contributions_deletion_protection" {
  description = "Stop the Contributions table being deleted by accident. Set false to tear the table down."
  type        = bool
  default     = true
}

variable "photos_force_destroy" {
  description = "Let terraform destroy delete the photos bucket even if it still holds report photos. Leave false: the photos are people's uploads."
  type        = bool
  default     = false
}

variable "site_domain" {
  description = "The site's own address, e.g. letscleanbrum.birminghamtechcollective.org (no https://). Setting it requests a certificate; the site keeps using the *.cloudfront.net address until use_site_domain is true. Leave empty for no custom domain. See \"Custom domain\" in infra/README.md."
  type        = string
  default     = ""

  validation {
    condition     = var.site_domain == "" || can(regex("^([a-z0-9]([a-z0-9-]*[a-z0-9])?\\.)+[a-z]{2,}$", var.site_domain))
    error_message = "site_domain must be a lower-case hostname, e.g. letscleanbrum.example.org (no https:// or trailing slash)."
  }
}

variable "use_site_domain" {
  description = "Serve the site on site_domain and use it as the site's address (email links, photo URLs, sign-in). Only set true once the DNS records from the site_domain_dns_records output are in place and the certificate shows as Issued."
  type        = bool
  default     = false

  validation {
    condition     = !var.use_site_domain || var.site_domain != ""
    error_message = "use_site_domain needs site_domain to be set."
  }
}
