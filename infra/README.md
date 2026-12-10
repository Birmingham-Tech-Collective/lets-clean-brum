# Infrastructure (Terraform)

Everything in AWS is defined here, in the London region (`eu-west-2`), at the lowest cost that
works (see [Docs/spec.md § 6](../Docs/spec.md#6-aws-architecture-cost-optimised)): no EC2, no RDS,
no NAT Gateway.

```
infra/
  bootstrap/   One-off, per AWS account: the S3 bucket for Terraform state, and a budget alert.
  envs/dev/    The app's environment, with its state stored in that bucket.
```

The layout follows the bootstrap + `envs/<name>` pattern from
[deaf-social](https://github.com/Birmingham-Tech-Collective/deaf-social/tree/main/infra).

## 1. Bootstrap the account (once)

You need Terraform 1.11 or later and the [AWS CLI](https://aws.amazon.com/cli/) signed in to the
account that will pay for this (see
[Docs/spec.md § 11](../Docs/spec.md#11-open-questions-to-settle-before-starting)). Check which
account you're using before creating anything:

```bash
aws sts get-caller-identity          # shows the account ID you're about to use
export AWS_PROFILE=<name>            # only if you use SSO or named profiles
```

```bash
cd infra/bootstrap
cp terraform.tfvars.example terraform.tfvars   # then put your email address in it
terraform init
terraform apply
```

This creates:

- **The state bucket** `lets-clean-brum-tfstate-<account id>`: private, versioned, encrypted,
  HTTPS-only. Old versions expire after 90 days, but the 10 most recent are always kept. Locking
  uses S3 lock files (`use_lockfile`), so there's no DynamoDB lock table to pay for.
- **A monthly budget** (default $5) that emails you at 80% of actual spend and when the forecast
  passes 100%. It counts usage before credits, so free-tier credits don't hide it.
- **GitHub's OIDC identity provider** (unless the account already has one), so workflows can sign
  in without stored keys.
- **Two IAM roles for GitHub Actions**: `lets-clean-brum-github-actions` (apply) and
  `lets-clean-brum-github-actions-plan` (read-only plan). See "Running Terraform from GitHub
  Actions" below.
- **A permissions boundary policy**, `lets-clean-brum-app-role-boundary`, that caps any IAM role
  CI creates.

The bootstrap is always applied by hand. CI never plans or applies `infra/bootstrap`.

AWS emails each budget address a confirmation link first. Open it while signed in to this AWS
account. Until you do, the address shows as *Pending* under **Billing → Budgets → Alerts** in the
console (there's a resend button there), and no alerts are sent.

## 2. Move the bootstrap's own state into the bucket

The first apply had to keep its state on your machine, because the bucket didn't exist yet. Move it
into the bucket so it isn't lost with your laptop:

```bash
BUCKET=$(terraform output -raw state_bucket_name)   # save this before changing the backend
cp backend.tf.example backend.tf
terraform init -migrate-state -backend-config="bucket=$BUCKET"   # answer "yes"
aws s3 ls "s3://$BUCKET/bootstrap/"                 # terraform.tfstate should be listed
rm terraform.tfstate terraform.tfstate.backup
```

`backend.tf` is safe to commit if you like: it contains no secrets or account IDs.

## 3. Initialise an environment

```bash
cd ../envs/dev
terraform init -backend-config="bucket=$BUCKET"
terraform apply      # creates the resources listed below
aws s3 ls "s3://$BUCKET/envs/dev/"                  # terraform.tfstate should be listed
```

Provider versions are pinned in each directory's `.terraform.lock.hcl` (committed), so your
machine and CI use the same AWS provider. To upgrade it on purpose, run `terraform init -upgrade`
and commit the changed lock file.

## What's in `envs/dev`

| File | Resources |
|---|---|
| `dynamodb.tf` | The `lets-clean-brum-dev-events` table: partition key `event_id`, on-demand billing, point-in-time recovery on. Deletion protection is on; set `events_deletion_protection = false` before destroying it. |
| `frontend.tf` | A private S3 bucket for the built frontend, and a CloudFront distribution in front of it: HTTPS on the free `*.cloudfront.net` address, origin access control (only CloudFront can read the bucket), long caching for hashed files, security headers, and every app route (`/events/…`, `/admin`) answered with `index.html`. Cheapest price class (Europe and North America). |
| `lambda.tf` | The `lets-clean-brum-dev-api` Lambda (Python 3.12, arm64) running FastAPI through Mangum; its log group (14 days); a role that can only Put/Get/Scan/Update/Delete items in the events table and write its own logs; and an API Gateway **HTTP API** with CORS and throttling (10 requests/second, bursts of 20) in front of it. |

### Recreating the Events table

To prove the table is fully defined in code (issue #8), turn deletion protection off, destroy just
the table, and create it again. This deletes every event in it.

```bash
cd infra/envs/dev
terraform apply   -var events_deletion_protection=false -target=aws_dynamodb_table.events
terraform destroy -var events_deletion_protection=false -target=aws_dynamodb_table.events
terraform apply   # recreates the table, with deletion protection back on
```

### Deploying the API code

Terraform creates the Lambda with a stand-in that answers every request with a 503 ("The API
hasn't been deployed yet"), and ignores code changes after that. To upload the real backend:

```bash
backend/scripts/package_lambda.sh             # builds backend/dist/lambda.zip for arm64
aws lambda update-function-code \
  --function-name "$(terraform -chdir=infra/envs/dev output -raw lambda_function_name)" \
  --zip-file fileb://backend/dist/lambda.zip
curl "$(terraform -chdir=infra/envs/dev output -raw api_url)health"   # {"status":"ok"}
```

The **backend-deploy** workflow (`.github/workflows/backend-deploy.yml`) does this automatically
whenever a change under `backend/` reaches `main`: it runs the tests (a failure stops the deploy),
packages the zip, updates the function's code and, if the `API_URL` repository variable is set
(`terraform output -raw api_url`), checks `/health` answers. Changes outside `backend/` (and the
workflow file itself) don't trigger it.

Browsers may only call the API from the CloudFront site and the extra origins in
`cors_allow_origins` (default: `http://localhost:5173`, for a local frontend against the deployed
API).

### Deploying the frontend

You need Node 22, AWS credentials for the account, and the outputs from `infra/envs/dev`. The site
is built with the API's address baked in, then uploaded:

```bash
cd frontend
npm ci
VITE_API_BASE_URL="$(terraform -chdir=../infra/envs/dev output -raw api_url)" npm run build
scripts/deploy.sh \
  "$(terraform -chdir=../infra/envs/dev output -raw web_bucket_name)" \
  "$(terraform -chdir=../infra/envs/dev output -raw cloudfront_distribution_id)"
```

`deploy.sh` caches the hashed files under `assets/` for a year and makes browsers re-check
`index.html` every time, then invalidates CloudFront so the new version shows straight away. The
**frontend-deploy** workflow (`.github/workflows/frontend-deploy.yml`) runs the checks, builds
with the API address from the `API_URL` repository variable and runs `deploy.sh` whenever a change
under `frontend/` reaches `main`. It needs the repository variables `AWS_ROLE_ARN`, `API_URL`,
`WEB_BUCKET_NAME` and `CLOUDFRONT_DISTRIBUTION_ID`, from `terraform output` in `infra/envs/dev`. Backend-only
changes don't trigger it.

Check the site works and the bucket is private. Run these from `frontend/`:

```bash
SITE=$(terraform -chdir=../infra/envs/dev output -raw site_url)
BUCKET=$(terraform -chdir=../infra/envs/dev output -raw web_bucket_name)
curl -sI "$SITE/" | head -1                    # HTTP/2 200: CloudFront serves the app
curl -sI "$SITE/events/anything" | head -1     # HTTP/2 200: app routes open the app
curl -sI "https://$BUCKET.s3.amazonaws.com/index.html" | head -1   # 403: S3 itself refuses
```

## Running Terraform from GitHub Actions

After the steps above, changes to `infra/envs/dev` don't need a laptop:

- **`terraform-plan.yml`** runs `terraform plan -lock=false` on every pull request that touches
  `infra/` and posts the plan as a comment (updated on each push). It only ever plans
  `infra/envs/dev`; `infra/bootstrap` stays manual.
- **`terraform-apply.yml`** runs `terraform apply` when a change to `infra/envs/dev` is merged to
  `main`.

They sign in to AWS with **OIDC**: GitHub gives each run a short-lived token, which AWS exchanges
for temporary credentials. No AWS keys are stored in GitHub. There are two roles, both made by the
bootstrap:

| Role | Used by | Who can assume it | Access |
|---|---|---|---|
| `lets-clean-brum-github-actions` | apply | runs on `main` only | manage `lets-clean-brum-dev-*` resources |
| `lets-clean-brum-github-actions-plan` | plan | pull requests in this repository (no forks) | read-only |

To switch them on:

1. Apply the bootstrap by hand (step 1). It also creates GitHub's identity provider in your
   account (set `create_github_oidc_provider = false` in `terraform.tfvars` if the account already
   has one) and the roles.
2. If `envs/dev` was applied before the permissions boundary existed (the Lambda's role gains
   `permissions_boundary`), the CI role can attach it itself, so no manual apply is needed.
3. In GitHub, go to **Settings → Secrets and variables → Actions → Variables** and add three
   repository *variables* (they aren't secret):

   | Variable | Value |
   |---|---|
   | `AWS_ROLE_ARN` | `terraform -chdir=infra/bootstrap output -raw github_actions_role_arn` |
   | `AWS_PLAN_ROLE_ARN` | `terraform -chdir=infra/bootstrap output -raw github_actions_plan_role_arn` |
   | `TF_STATE_BUCKET` | `terraform -chdir=infra/bootstrap output -raw state_bucket_name` |

Until `AWS_ROLE_ARN` and `AWS_PLAN_ROLE_ARN` are set, the AWS workflows are skipped, so the
repository works without an AWS account.

**What the apply role can do.** Only manage resources named `lets-clean-brum-dev-*`, read and write
`envs/` state in the state bucket, and manage CloudFront and API Gateway (their IDs are generated,
so they can't be narrowed by name). It can only create IAM roles that carry the
`lets-clean-brum-app-role-boundary` permissions boundary, which allows nothing beyond the app's
table and logs, so a workflow can't hand itself more power. It can attach that boundary to an
existing app role, but never remove it or use a different one.

**The plan role is read-only.** It can read `envs/` state and describe the dev resources, nothing
more, and it plans with `-lock=false` so it never writes state. A pull request that edits the
workflow can't change anything in AWS with it.

**Protect `main`.** Apply runs with `-auto-approve` as soon as a change is merged, and it plans
afresh, so protect `main` in **Settings → Branches**: require a pull request with a review, and
require the **Plan infra/envs/dev** check (the Terraform plan workflow) to pass before merging.
(The workflow only runs for pull requests that touch `infra/`, so GitHub leaves the check pending on
other pull requests. If that gets in the way, don't require it.)

## Checking changes without AWS

CI runs `terraform fmt -check` and `terraform init -backend=false && terraform validate` on every
pull request. Neither needs AWS credentials. To do the same locally:

```bash
terraform -chdir=infra/envs/dev init -backend=false
terraform -chdir=infra/envs/dev validate
```
