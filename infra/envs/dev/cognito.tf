# Accounts: an Amazon Cognito user pool. People sign in with email + password or with Google, on
# Cognito's hosted sign-in page (the "classic" hosted UI), using the OAuth2 authorization code flow
# with PKCE. Guests have no account. Members of the `moderators` group are the app's moderators.
#
# Cost: the Lite tier is free for the first 10,000 monthly active users (direct and social
# sign-in), then pennies per user. Cognito's own emails (verification codes, password resets) are
# free, capped at 50 a day.

locals {
  cognito_domain_prefix = coalesce(var.cognito_domain_prefix, local.name_prefix)
  cognito_domain        = "${local.cognito_domain_prefix}.auth.${var.aws_region}.amazoncognito.com"
}

resource "aws_cognito_user_pool" "main" {
  name = "${local.name_prefix}-users"

  # Lite is the cheapest tier. It has the classic hosted UI (managed login v2 needs Essentials).
  user_pool_tier      = "LITE"
  deletion_protection = var.cognito_deletion_protection ? "ACTIVE" : "INACTIVE"

  # Email is the username; Cognito emails a code to check it's theirs.
  username_attributes      = ["email"]
  auto_verified_attributes = ["email"]

  username_configuration {
    case_sensitive = false
  }

  password_policy {
    minimum_length                   = 10
    require_lowercase                = true
    require_uppercase                = true
    require_numbers                  = true
    require_symbols                  = false
    temporary_password_validity_days = 7
  }

  account_recovery_setting {
    recovery_mechanism {
      name     = "verified_email"
      priority = 1
    }
  }

  # Anyone can create an account.
  admin_create_user_config {
    allow_admin_create_user_only = false
  }

  email_configuration {
    email_sending_account = "COGNITO_DEFAULT"
  }
}

# The sign-in page: <prefix>.auth.<region>.amazoncognito.com.
resource "aws_cognito_user_pool_domain" "main" {
  domain       = local.cognito_domain_prefix
  user_pool_id = aws_cognito_user_pool.main.id

  managed_login_version = 1 # classic hosted UI, the one the Lite tier has
}

resource "aws_cognito_user_group" "moderators" {
  name         = "moderators"
  user_pool_id = aws_cognito_user_pool.main.id
  description  = "Can change the status of and delete any clean-up, and use /admin."
}

# Sign in with Google. Optional: it exists only once google_client_id is set.
resource "aws_cognito_identity_provider" "google" {
  count = var.google_client_id != "" ? 1 : 0

  user_pool_id  = aws_cognito_user_pool.main.id
  provider_name = "Google"
  provider_type = "Google"

  provider_details = {
    client_id        = var.google_client_id
    client_secret    = var.google_client_secret
    authorize_scopes = "openid email profile"
  }

  attribute_mapping = {
    email = "email"
    # Without this, Cognito marks federated emails unverified and the backend rejects the token.
    email_verified = "email_verified"
    name           = "name"
    username       = "sub"
  }
}

# The frontend: a public client (a browser can't keep a secret), so no client secret.
resource "aws_cognito_user_pool_client" "web" {
  name         = "${local.name_prefix}-web"
  user_pool_id = aws_cognito_user_pool.main.id

  generate_secret = false

  allowed_oauth_flows                  = ["code"]
  allowed_oauth_flows_user_pool_client = true
  allowed_oauth_scopes                 = ["openid", "email", "profile"]
  supported_identity_providers         = concat(["COGNITO"], aws_cognito_identity_provider.google[*].provider_name)

  # Both the custom domain (once in use) and the *.cloudfront.net address may sign in.
  callback_urls = [for o in concat(local.site_origins, var.cognito_extra_callback_origins) : "${o}/auth/callback"]
  logout_urls   = [for o in concat(local.site_origins, var.cognito_extra_callback_origins) : "${o}/"]

  explicit_auth_flows           = ["ALLOW_REFRESH_TOKEN_AUTH", "ALLOW_USER_SRP_AUTH"]
  prevent_user_existence_errors = "ENABLED"

  # Short, because deleting an account doesn't revoke tokens already issued (see Docs/spec.md,
  # Accounts). The refresh token keeps people signed in; the frontend refreshes in the background.
  id_token_validity      = 30
  access_token_validity  = 30
  refresh_token_validity = 30

  token_validity_units {
    id_token      = "minutes"
    access_token  = "minutes"
    refresh_token = "days"
  }
}
