# ---------------------------------------------------------------------------------------------
# GitHub Actions → AWS without stored keys (OIDC). Each workflow run gets a short-lived token from
# GitHub, which AWS swaps for temporary credentials for the role below. Nothing secret is kept in
# GitHub: the workflows only need the roles' ARNs, as the repository variables AWS_ROLE_ARN (apply)
# and AWS_PLAN_ROLE_ARN (plan).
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

# The apply role: only this repository's main branch may use it. (Pull requests, including ones
# from branches in this repository, can't assume it.)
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
      values   = ["${var.github_oidc_subject_prefix}:ref:refs/heads/main"]
    }
  }
}

# The plan role: only pull request runs in this repository. It is read-only (see below), so a
# pull request that edits the workflow can't change anything in AWS. Forks get no token at all.
data "aws_iam_policy_document" "github_plan_trust" {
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
      values   = ["${var.github_oidc_subject_prefix}:pull_request"]
    }
  }
}

resource "aws_iam_role" "github_actions" {
  name                 = "${local.prefix}-github-actions"
  description          = "Used by ${var.github_repository}'s workflows on main: Terraform apply."
  assume_role_policy   = data.aws_iam_policy_document.github_trust.json
  max_session_duration = 3600
}

resource "aws_iam_role" "github_actions_plan" {
  name                 = "${local.prefix}-github-actions-plan"
  description          = "Used by ${var.github_repository}'s pull request workflows: read-only Terraform plan."
  assume_role_policy   = data.aws_iam_policy_document.github_plan_trust.json
  max_session_duration = 3600
}

# The most any role that CI creates may do (the Lambda functions' roles and the scheduler's). CI can only create or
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
      "dynamodb:Query",
      "dynamodb:BatchWriteItem",
    ]
    # The trailing * in the name also covers the tables' indexes (table/<name>/index/<index>).
    resources = [for name in local.env_names : "arn:aws:dynamodb:${var.aws_region}:${local.account_id}:table/${name}"]
  }

  # Report photos: the API may read, write and delete objects in the app's photos bucket, and
  # nothing else in S3 (no other buckets). The role policy in envs/dev narrows it
  # further, to the staged/ and photos/ prefixes. The bucket is <project>-<env>-photos-<account>.
  statement {
    sid       = "ReportPhotos"
    actions   = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"]
    resources = [for env in var.ci_environments : "arn:aws:s3:::${var.project}-${env}-photos-*/*"]
  }

  # ListBucket on the photos bucket itself, so a missing key answers 404 rather than 403 (see
  # envs/dev/lambda.tf). It's the only S3 action on a bucket (not its objects) the boundary allows.
  statement {
    sid       = "ReportPhotosBucket"
    actions   = ["s3:ListBucket"]
    resources = [for env in var.ci_environments : "arn:aws:s3:::${var.project}-${env}-photos-*"]
  }

  # "Delete my account": the API may remove a user from the app's user pools, nothing more. (The
  # CI roles' own Deny on cognito-idp:Admin* is unaffected: it limits what CI itself can call, not
  # what a role it creates may be given.)
  # (userpool/* is as narrow as a boundary can be: pool ids are random. The role policy in
  # envs/dev names the one pool.)
  statement {
    sid       = "DeleteAccounts"
    actions   = ["cognito-idp:AdminDeleteUser"]
    resources = ["arn:aws:cognito-idp:${var.aws_region}:${local.account_id}:userpool/*"]
  }

  # Notification emails. SES identities are named after the address, so they can't be matched
  # by project prefix. With notify_from_email set, only that From address is allowed; without
  # it any identity in the account is (the role policies in envs/dev still narrow it).
  statement {
    sid       = "SendEmail"
    actions   = ["ses:SendEmail"]
    resources = ["arn:aws:ses:${var.aws_region}:${local.account_id}:identity/*"]

    dynamic "condition" {
      for_each = var.notify_from_email != "" ? [1] : []
      content {
        test     = "StringEquals"
        variable = "ses:FromAddress"
        values   = [var.notify_from_email]
      }
    }
  }

  # The scheduler's role may start the app's functions (the daily reminders), nothing else.
  statement {
    sid       = "InvokeAppFunctions"
    actions   = ["lambda:InvokeFunction"]
    resources = [for name in local.env_names : "arn:aws:lambda:${var.aws_region}:${local.account_id}:function:${name}"]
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
    sid       = "TerraformState"
    actions   = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"]
    resources = ["${aws_s3_bucket.state.arn}/envs/*"]
  }

  statement {
    sid       = "TerraformStateList"
    actions   = ["s3:ListBucket"]
    resources = [aws_s3_bucket.state.arn]

    condition {
      test     = "StringLike"
      variable = "s3:prefix"
      values   = ["envs/*"]
    }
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
  # Tagging is its own action: creating a stage with tags (envs/dev's default_tags) needs TagResource.
  statement {
    sid = "HttpApis"
    actions = [
      "apigateway:GET",
      "apigateway:POST",
      "apigateway:PUT",
      "apigateway:PATCH",
      "apigateway:DELETE",
      "apigateway:TagResource",
      "apigateway:UntagResource",
    ]
    resources = ["arn:aws:apigateway:${var.aws_region}::/*"]
  }

  # Accounts. User pool ARNs use generated IDs, so they can't be narrowed by name, and
  # CreateUserPool can't be limited to a resource at all.
  statement {
    sid       = "CreateUserPools"
    actions   = ["cognito-idp:CreateUserPool"]
    resources = ["*"]
  }

  # The management calls Terraform makes. No data-plane Admin* actions (creating users, setting
  # passwords, adding people to groups): those are denied below.
  statement {
    sid = "UserPools"
    actions = [
      "cognito-idp:UpdateUserPool",
      "cognito-idp:DeleteUserPool",
      "cognito-idp:DescribeUserPool",
      "cognito-idp:AddCustomAttributes",
      "cognito-idp:CreateUserPoolClient",
      "cognito-idp:UpdateUserPoolClient",
      "cognito-idp:DeleteUserPoolClient",
      "cognito-idp:DescribeUserPoolClient",
      "cognito-idp:CreateUserPoolDomain",
      "cognito-idp:UpdateUserPoolDomain",
      "cognito-idp:DeleteUserPoolDomain",
      "cognito-idp:CreateGroup",
      "cognito-idp:UpdateGroup",
      "cognito-idp:DeleteGroup",
      "cognito-idp:GetGroup",
      "cognito-idp:ListGroups",
      "cognito-idp:CreateIdentityProvider",
      "cognito-idp:UpdateIdentityProvider",
      "cognito-idp:DeleteIdentityProvider",
      "cognito-idp:DescribeIdentityProvider",
      "cognito-idp:GetUserPoolMfaConfig",
      "cognito-idp:SetUserPoolMfaConfig",
      "cognito-idp:GetUICustomization",
      "cognito-idp:SetUICustomization",
      "cognito-idp:GetLogDeliveryConfiguration",
      "cognito-idp:SetLogDeliveryConfiguration",
      "cognito-idp:ListTagsForResource",
      "cognito-idp:TagResource",
      "cognito-idp:UntagResource",
    ]
    resources = ["arn:aws:cognito-idp:${var.aws_region}:${local.account_id}:userpool/*"]
  }

  # Looking up a domain isn't scoped to a user pool, so IAM evaluates it against "*".
  statement {
    sid       = "DescribeUserPoolDomain"
    actions   = ["cognito-idp:DescribeUserPoolDomain"]
    resources = ["*"]
  }

  statement {
    sid       = "NoUserAdministration"
    effect    = "Deny"
    actions   = ["cognito-idp:Admin*"]
    resources = ["*"]
  }

  # The daily reminder schedule.
  statement {
    sid = "AppSchedules"
    actions = [
      "scheduler:CreateSchedule",
      "scheduler:UpdateSchedule",
      "scheduler:DeleteSchedule",
      "scheduler:GetSchedule",
      "scheduler:ListTagsForResource",
      "scheduler:TagResource",
      "scheduler:UntagResource",
    ]
    resources = [for name in local.env_names : "arn:aws:scheduler:${var.aws_region}:${local.account_id}:schedule/default/${name}"]
  }

  # The sender's email identity. Identities are named after the address, so no prefix applies.
  statement {
    sid = "EmailIdentities"
    actions = [
      "ses:CreateEmailIdentity",
      "ses:GetEmailIdentity",
      "ses:DeleteEmailIdentity",
      "ses:PutEmailIdentity*",
      "ses:ListTagsForResource",
      "ses:TagResource",
      "ses:UntagResource",
    ]
    resources = ["arn:aws:ses:${var.aws_region}:${local.account_id}:identity/*"]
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

  # The site's own domain: a certificate in us-east-1, the only region CloudFront takes them from.
  # Requesting one can't be narrowed to a resource (the ARN doesn't exist yet), only to the region.
  statement {
    sid       = "RequestCertificates"
    actions   = ["acm:RequestCertificate"]
    resources = ["*"]

    condition {
      test     = "StringEquals"
      variable = "aws:RequestedRegion"
      values   = ["us-east-1"]
    }
  }

  # Certificate ARNs use generated IDs too. Listing is account-wide; CloudFront checks the caller
  # can see the certificate when it's attached to the distribution.
  statement {
    sid = "Certificates"
    actions = [
      "acm:DescribeCertificate",
      "acm:GetCertificate",
      "acm:ListTagsForCertificate",
      "acm:AddTagsToCertificate",
    ]
    resources = ["arn:aws:acm:us-east-1:${local.account_id}:certificate/*"]
  }

  # The account may hold other projects' certificates (it's shared with deaf-social), so deleting
  # or untagging one needs this project's Project tag, which envs/dev's default_tags put on it.
  statement {
    sid       = "OwnCertificates"
    actions   = ["acm:DeleteCertificate", "acm:RemoveTagsFromCertificate"]
    resources = ["arn:aws:acm:us-east-1:${local.account_id}:certificate/*"]

    condition {
      test     = "StringEquals"
      variable = "aws:ResourceTag/Project"
      values   = [var.project]
    }
  }

  statement {
    sid       = "ListCertificates"
    actions   = ["acm:ListCertificates"]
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

  # Lambda runs the functions as their roles; the scheduler starts the reminders as its role.
  statement {
    sid       = "PassAppRoles"
    actions   = ["iam:PassRole"]
    resources = [for name in local.env_names : "arn:aws:iam::${local.account_id}:role/${name}"]

    condition {
      test     = "StringEquals"
      variable = "iam:PassedToService"
      values   = ["lambda.amazonaws.com", "scheduler.amazonaws.com"]
    }
  }

  # Attaching the boundary to an existing app role (one made before the boundary existed) is
  # allowed, but only this boundary.
  statement {
    sid       = "AttachBoundaryToAppRoles"
    actions   = ["iam:PutRolePermissionsBoundary"]
    resources = [for name in local.env_names : "arn:aws:iam::${local.account_id}:role/${name}"]

    condition {
      test     = "StringEquals"
      variable = "iam:PermissionsBoundary"
      values   = [aws_iam_policy.app_role_boundary.arn]
    }
  }

  # CI may never drop the boundary, or swap it for a different one.
  statement {
    sid       = "NoBoundaryRemoval"
    effect    = "Deny"
    actions   = ["iam:DeleteRolePermissionsBoundary"]
    resources = ["*"]
  }

  statement {
    sid       = "NoBoundarySwap"
    effect    = "Deny"
    actions   = ["iam:PutRolePermissionsBoundary"]
    resources = ["*"]

    condition {
      test     = "StringNotEquals"
      variable = "iam:PermissionsBoundary"
      values   = [aws_iam_policy.app_role_boundary.arn]
    }
  }
}

resource "aws_iam_role_policy" "github_actions" {
  name   = "manage-app-resources"
  role   = aws_iam_role.github_actions.id
  policy = data.aws_iam_policy_document.github_actions.json
}

# What `terraform plan -lock=false` needs to refresh infra/envs/dev: reads only, no state writes.
data "aws_iam_policy_document" "github_actions_plan" {
  statement {
    sid       = "TerraformStateRead"
    actions   = ["s3:GetObject"]
    resources = ["${aws_s3_bucket.state.arn}/envs/*"]
  }

  statement {
    sid       = "TerraformStateList"
    actions   = ["s3:ListBucket"]
    resources = [aws_s3_bucket.state.arn]

    condition {
      test     = "StringLike"
      variable = "s3:prefix"
      values   = ["envs/*"]
    }
  }

  statement {
    sid       = "AppTablesRead"
    actions   = ["dynamodb:Describe*", "dynamodb:List*"]
    resources = [for name in local.env_names : "arn:aws:dynamodb:${var.aws_region}:${local.account_id}:table/${name}"]
  }

  statement {
    sid       = "AppFunctionsRead"
    actions   = ["lambda:Get*", "lambda:List*"]
    resources = [for name in local.env_names : "arn:aws:lambda:${var.aws_region}:${local.account_id}:function:${name}"]
  }

  # Log groups are found by listing, so these can't be narrowed by name.
  statement {
    sid       = "LogsRead"
    actions   = ["logs:Describe*", "logs:ListTagsForResource"]
    resources = ["*"]
  }

  statement {
    sid       = "HttpApisRead"
    actions   = ["apigateway:GET"]
    resources = ["arn:aws:apigateway:${var.aws_region}::/*"]
  }

  statement {
    sid       = "UserPoolsRead"
    actions   = ["cognito-idp:Describe*", "cognito-idp:Get*", "cognito-idp:List*"]
    resources = ["arn:aws:cognito-idp:${var.aws_region}:${local.account_id}:userpool/*"]
  }

  statement {
    sid       = "DescribeUserPoolDomain"
    actions   = ["cognito-idp:DescribeUserPoolDomain"]
    resources = ["*"]
  }

  statement {
    sid       = "AppSchedulesRead"
    actions   = ["scheduler:GetSchedule", "scheduler:ListTagsForResource"]
    resources = [for name in local.env_names : "arn:aws:scheduler:${var.aws_region}:${local.account_id}:schedule/default/${name}"]
  }

  statement {
    sid       = "EmailIdentitiesRead"
    actions   = ["ses:GetEmailIdentity", "ses:ListTagsForResource"]
    resources = ["arn:aws:ses:${var.aws_region}:${local.account_id}:identity/*"]
  }

  statement {
    sid     = "AppBucketsRead"
    actions = ["s3:Get*", "s3:List*"]
    resources = flatten([for name in local.env_names : [
      "arn:aws:s3:::${name}",
      "arn:aws:s3:::${name}/*",
    ]])
  }

  statement {
    sid       = "CloudFrontRead"
    actions   = ["cloudfront:Get*", "cloudfront:List*", "cloudfront:Describe*"]
    resources = ["*"]
  }

  statement {
    sid       = "CertificatesRead"
    actions   = ["acm:DescribeCertificate", "acm:GetCertificate", "acm:ListTagsForCertificate"]
    resources = ["arn:aws:acm:us-east-1:${local.account_id}:certificate/*"]
  }

  statement {
    sid       = "AppRolesRead"
    actions   = ["iam:Get*", "iam:List*"]
    resources = [for name in local.env_names : "arn:aws:iam::${local.account_id}:role/${name}"]
  }

  statement {
    sid       = "BoundaryPolicyRead"
    actions   = ["iam:GetPolicy", "iam:GetPolicyVersion"]
    resources = [aws_iam_policy.app_role_boundary.arn]
  }
}

resource "aws_iam_role_policy" "github_actions_plan" {
  name   = "read-app-resources"
  role   = aws_iam_role.github_actions_plan.id
  policy = data.aws_iam_policy_document.github_actions_plan.json
}
