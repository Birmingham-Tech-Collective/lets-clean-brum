# ---------------------------------------------------------------------------------------------
# GitHub Actions → AWS without stored keys (OIDC). Each workflow run gets a short-lived token from
# GitHub, which AWS swaps for temporary credentials for the role below. Nothing secret is kept in
# GitHub: the workflows only need the role's ARN, as the repository variable AWS_ROLE_ARN.
# ---------------------------------------------------------------------------------------------

locals {
  account_id = data.aws_caller_identity.current.account_id
  # Everything an environment's Terraform and deploys touch is named <project>-<environment>-...,
  # e.g. lets-clean-brum-dev-events. These are the name patterns CI may manage. (The state
  # bucket, lets-clean-brum-tfstate-..., deliberately doesn't match.)
  prefix    = var.project
  env_names = [for env in var.ci_environments : "${var.project}-${env}-*"]
}

# One per AWS account. If another project already created it, set create_github_oidc_provider
# to false and the existing one is used.
resource "aws_iam_openid_connect_provider" "github" {
  count          = var.create_github_oidc_provider ? 1 : 0
  url            = "https://token.actions.githubusercontent.com"
  client_id_list = ["sts.amazonaws.com"]
}

data "aws_iam_openid_connect_provider" "github" {
  count = var.create_github_oidc_provider ? 0 : 1
  url   = "https://token.actions.githubusercontent.com"
}

locals {
  github_oidc_provider_arn = (var.create_github_oidc_provider
    ? aws_iam_openid_connect_provider.github[0].arn
  : data.aws_iam_openid_connect_provider.github[0].arn)
}

# Only this repository may use the role, and only from main (apply and deploys) or from a pull
# request in the repository itself (plan). Pull requests from forks get no token at all.
data "aws_iam_policy_document" "github_trust" {
  statement {
    actions = ["sts:AssumeRoleWithWebIdentity"]

    principals {
      type        = "Federated"
      identifiers = [local.github_oidc_provider_arn]
    }

    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:aud"
      values   = ["sts.amazonaws.com"]
    }

    condition {
      test     = "StringLike"
      variable = "token.actions.githubusercontent.com:sub"
      values = [
        "repo:${var.github_repository}:ref:refs/heads/main",
        "repo:${var.github_repository}:pull_request",
      ]
    }
  }
}

resource "aws_iam_role" "github_actions" {
  name                 = "${local.prefix}-github-actions"
  description          = "Used by ${var.github_repository}'s workflows: Terraform plan/apply and deploys."
  assume_role_policy   = data.aws_iam_policy_document.github_trust.json
  max_session_duration = 3600
}

# The most any role that CI creates may do (the Lambda's role, today). CI can only create or
# change roles that carry this boundary, so it can't make itself a more powerful role.
data "aws_iam_policy_document" "app_role_boundary" {
  statement {
    sid = "AppTables"
    actions = [
      "dynamodb:PutItem",
      "dynamodb:GetItem",
      "dynamodb:Scan",
      "dynamodb:UpdateItem",
      "dynamodb:DeleteItem",
    ]
    resources = [for name in local.env_names : "arn:aws:dynamodb:${var.aws_region}:${local.account_id}:table/${name}"]
  }

  statement {
    sid       = "OwnLogs"
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents"]
    resources = [for name in local.env_names : "arn:aws:logs:${var.aws_region}:${local.account_id}:log-group:/aws/lambda/${name}:*"]
  }
}

resource "aws_iam_policy" "app_role_boundary" {
  name        = "${local.prefix}-app-role-boundary"
  description = "Permissions boundary for roles created by ${var.github_repository}'s Terraform."
  policy      = data.aws_iam_policy_document.app_role_boundary.json
}

# What the workflows may do: manage the listed environments' resources, read and lock their
# Terraform state, and deploy code. Nothing else in the account.
data "aws_iam_policy_document" "github_actions" {
  statement {
    sid     = "TerraformState"
    actions = ["s3:ListBucket", "s3:GetObject", "s3:PutObject", "s3:DeleteObject"]
    resources = [
      aws_s3_bucket.state.arn,
      "${aws_s3_bucket.state.arn}/envs/*",
    ]
  }

  statement {
    sid       = "AppTables"
    actions   = ["dynamodb:*"]
    resources = [for name in local.env_names : "arn:aws:dynamodb:${var.aws_region}:${local.account_id}:table/${name}"]
  }

  statement {
    sid       = "AppFunctions"
    actions   = ["lambda:*"]
    resources = [for name in local.env_names : "arn:aws:lambda:${var.aws_region}:${local.account_id}:function:${name}"]
  }

  statement {
    sid     = "AppLogs"
    actions = ["logs:*"]
    resources = flatten([for name in local.env_names : [
      "arn:aws:logs:${var.aws_region}:${local.account_id}:log-group:/aws/lambda/${name}",
      "arn:aws:logs:${var.aws_region}:${local.account_id}:log-group:/aws/lambda/${name}:*",
    ]])
  }

  statement {
    sid       = "ListLogGroups"
    actions   = ["logs:DescribeLogGroups"]
    resources = ["*"]
  }

  # API Gateway resource ARNs use generated IDs, not names, so this can't be narrowed further.
  statement {
    sid       = "HttpApis"
    actions   = ["apigateway:GET", "apigateway:POST", "apigateway:PUT", "apigateway:PATCH", "apigateway:DELETE", "apigateway:TagResource", "apigateway:UntagResource"]
    resources = ["arn:aws:apigateway:${var.aws_region}::/*"]
  }

  statement {
    sid     = "AppBuckets"
    actions = ["s3:*"]
    resources = flatten([for name in local.env_names : [
      "arn:aws:s3:::${name}",
      "arn:aws:s3:::${name}/*",
    ]])
  }

  # CloudFront distributions are also identified by generated IDs.
  statement {
    sid       = "CloudFront"
    actions   = ["cloudfront:*"]
    resources = ["*"]
  }

  statement {
    sid = "AppRolesRead"
    actions = [
      "iam:GetRole",
      "iam:GetRolePolicy",
      "iam:ListRolePolicies",
      "iam:ListAttachedRolePolicies",
      "iam:ListInstanceProfilesForRole",
      "iam:ListRoleTags",
      "iam:DeleteRole",
      "iam:DeleteRolePolicy",
      "iam:TagRole",
      "iam:UntagRole",
      "iam:UpdateRole",
      "iam:UpdateAssumeRolePolicy",
    ]
    resources = [for name in local.env_names : "arn:aws:iam::${local.account_id}:role/${name}"]
  }

  # Creating a role, or changing what it may do, only works with the boundary attached.
  statement {
    sid       = "AppRolesWriteWithBoundary"
    actions   = ["iam:CreateRole", "iam:PutRolePolicy", "iam:AttachRolePolicy", "iam:DetachRolePolicy"]
    resources = [for name in local.env_names : "arn:aws:iam::${local.account_id}:role/${name}"]

    condition {
      test     = "StringEquals"
      variable = "iam:PermissionsBoundary"
      values   = [aws_iam_policy.app_role_boundary.arn]
    }
  }

  statement {
    sid       = "PassAppRolesToLambda"
    actions   = ["iam:PassRole"]
    resources = [for name in local.env_names : "arn:aws:iam::${local.account_id}:role/${name}"]

    condition {
      test     = "StringEquals"
      variable = "iam:PassedToService"
      values   = ["lambda.amazonaws.com"]
    }
  }

  statement {
    sid       = "NoBoundaryRemoval"
    effect    = "Deny"
    actions   = ["iam:DeleteRolePermissionsBoundary", "iam:PutRolePermissionsBoundary"]
    resources = ["*"]
  }
}

resource "aws_iam_role_policy" "github_actions" {
  name   = "manage-app-resources"
  role   = aws_iam_role.github_actions.id
  policy = data.aws_iam_policy_document.github_actions.json
}
