# Infrastructure (Terraform)

Everything in AWS is defined here, in the London region (`eu-west-2`), at the lowest cost that
works (see [Docs/spec.md § 6](../Docs/spec.md#6-aws-architecture-cost-optimised)): no EC2, no RDS,
no NAT Gateway.

```
infra/
  bootstrap/   One-off, per AWS account: the S3 bucket for Terraform state, and a budget alert.
  envs/dev/    The app's environment, with its state stored in that bucket.
```

Once it's deployed, [Docs/operations.md](../Docs/operations.md) covers looking after it: accounts,
what someone has done on the site, logs, email and deploys.

The layout follows the bootstrap + `envs/<name>` pattern from
[deaf-social](https://github.com/Birmingham-Tech-Collective/deaf-social/tree/main/infra).

## Where Terraform runs

**`infra/envs/dev` is applied only by the Terraform apply workflow, from a commit on `main`**:
either by merging a pull request or with **Run workflow** on `main` in the Actions tab. Don't run
`terraform apply` (or `destroy`, `import`, `state rm`…) against it from your own machine, except in
an emergency (below). Reading is fine: `terraform init`, `output` and `plan -lock=false` change
nothing.

Why:

- **What's applied is what's on `main`.** Its plan was reviewed on the pull request, and the state
  always matches code anyone can read. A laptop can be on an unmerged branch or have local edits.
- **A local run has different inputs.** CI passes settings that live only in GitHub:
  `NOTIFY_FROM_EMAIL`, `SITE_DOMAIN`, `USE_SITE_DOMAIN`, `GOOGLE_CLIENT_ID` and the
  `GOOGLE_CLIENT_SECRET` secret. Applying without them takes the custom domain off CloudFront and
  removes Google sign-in.
- **One writer, one record.** Every change is in the Actions log, with the same Terraform and
  provider versions each time.

`infra/bootstrap` is the exception: CI never touches it, so it's always applied by hand (steps 1
and 2). Even so, apply it from an up-to-date, clean checkout of `main`.

### In an emergency

Only when the live site is broken, the fix can't wait, and the workflow can't do it (GitHub
Actions is down, or the CI role itself is what's broken):

1. Say so first, in an issue or wherever the team talks, and say what you're about to change.
2. Work from `main` exactly: `git fetch && git switch --detach origin/main`, with a clean tree.
3. Give Terraform the same inputs as CI, for example `TF_VAR_notify_from_email`, `TF_VAR_site_domain`,
   `TF_VAR_use_site_domain=true`, `TF_VAR_google_client_id` and `TF_VAR_google_client_secret`
   (the secret is in the Google Cloud console: GitHub won't show it back). Then plan to a file,
   check it changes only what you meant to change, and apply exactly that plan:

   ```bash
   cd infra/envs/dev
   terraform init -backend-config="bucket=lets-clean-brum-tfstate-<account id>"
   terraform plan -out=emergency.tfplan
   terraform apply emergency.tfplan
   ```
4. Afterwards, land any code change through a pull request. Then run **Terraform apply** from the
   Actions tab and check that it reports no changes, so CI and the state agree again.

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

**Sharing an account with another project** (this app uses the same account as
[deaf-social](https://github.com/Birmingham-Tech-Collective/deaf-social)): nothing here clashes
with it by name, since everything is called `lets-clean-brum-...`. Two settings in
`terraform.tfvars` matter:

- `create_github_oidc_provider = false`: an account has only one GitHub identity provider, and
  deaf-social's bootstrap already made it. Without this the apply fails with *EntityAlreadyExists*.
- `budget_limit_usd`: the budget counts **the whole account's** spend, deaf-social's included, so
  set it above what the account already costs a month (see **Billing → Bills**) or it alerts
  straight away.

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

`infra/envs/dev` is created by CI, not from your machine (see "Where Terraform runs" above). Set
the repository variables in "Running Terraform from GitHub Actions" and "Accounts, sign-ups and
emails" below, then run **Terraform apply** from the Actions tab on `main`. To read its outputs
locally afterwards:

```bash
cd ../envs/dev
terraform init -backend-config="bucket=$BUCKET"
terraform output                                    # read-only
aws s3 ls "s3://$BUCKET/envs/dev/"                  # terraform.tfstate should be listed
```

Provider versions are pinned in each directory's `.terraform.lock.hcl` (committed), so your
machine and CI use the same AWS provider. To upgrade it on purpose, run `terraform init -upgrade`
and commit the changed lock file.

## What's in `envs/dev`

| File | Resources |
|---|---|
| `dynamodb.tf` | The `lets-clean-brum-dev-events` table: partition key `event_id`, on-demand billing, point-in-time recovery on. Deletion protection is on; set `events_deletion_protection = false` before destroying it. |
| `frontend.tf` | A private S3 bucket for the built frontend, and a CloudFront distribution in front of it: HTTPS on the free `*.cloudfront.net` address (and the site's own domain once it's switched on, see `domain.tf`), origin access control (only CloudFront can read the bucket), long caching for hashed files, security headers, and every app route (`/events/…`, `/admin`) answered with `index.html`. Cheapest price class (Europe and North America). |
| `lambda.tf` | The `lets-clean-brum-dev-api` Lambda (Python 3.12, arm64) running FastAPI through Mangum; its log group (14 days); a role that can only use the events, signups and reports tables, read and write report photos in the photos bucket, delete users from the user pool (account deletion), send email from the verified address and write its own logs; and an API Gateway **HTTP API** with CORS and throttling (10 requests/second, bursts of 20) in front of it. |
| `dynamodb.tf` (continued) | The `lets-clean-brum-dev-signups` table: partition key `event_id`, sort key `signup_id`, indexes `by_email` and `by_token`, on-demand, point-in-time recovery and deletion protection on, and a time-to-live on `expires_at` so unconfirmed sign-ups clear themselves. |
| `cognito.tf` | Accounts: a Cognito user pool (Lite tier) with email as the username, self sign-up and a `moderators` group; the hosted sign-in page at `<prefix>.auth.eu-west-2.amazoncognito.com`; a public app client for the frontend (authorization code flow with PKCE); and, once `google_client_id` is set, Google as an identity provider. |
| `dynamodb.tf` (continued) | The `lets-clean-brum-dev-reports` table: partition key `report_id`, index `by_reporter` (`reporter_id`, `created_at`), on-demand, point-in-time recovery and deletion protection on, and a time-to-live on `expires_at` (the daily upload counters). |
| `photos.tf` | The private `lets-clean-brum-dev-photos-<account id>` bucket for report photos: all public access blocked, owner-enforced, SSE-S3, **no versioning**, uploads under `staged/` expire after a day (24 to 48 hours in practice: S3 lifecycle rules run once a day at midnight UTC), incomplete multipart uploads are aborted, and a bucket policy that lets only the CloudFront distribution read `photos/*`. Its own origin access control. `frontend.tf` adds the bucket as a second origin and a `photos/*` behaviour (GET/HEAD, the managed caching policy; the SPA rewrite is not attached). |
| `ses.tf` | The verified sender address for notification emails (`notify_from_email`). |
| `reminders.tf` | The `lets-clean-brum-dev-reminders` Lambda (same code as the API, handler `reminders_handler`) with its own role and log group, and an EventBridge Scheduler schedule that runs it at 07:00 Europe/London every day. |
| `domain.tf` | Optional: a free ACM certificate in `us-east-1` for the site's own domain (`site_domain`), and a check that it's issued before CloudFront uses it (`use_site_domain`). A second AWS provider, `aws.us_east_1` in `versions.tf`, is used for nothing else. See "Custom domain" below. |

### Accounts, sign-ups and emails

Terraform builds all of this, but a few steps can't be automated. Do them in this order.

**0. Re-apply `infra/bootstrap` by hand, first.** The permissions boundary and the CI roles' policies
now cover Cognito, the scheduler and SES. Until you apply them, the plan and apply workflows fail
with AccessDenied. In `infra/bootstrap`, optionally set `notify_from_email` in `terraform.tfvars`
(the same address as below) so the boundary only lets app roles send email from it; empty leaves
sending open to any SES identity in the account. Then run `terraform apply`.

**1. Set the settings before the first plan or apply.**
- `NOTIFY_FROM_EMAIL` (repository **variable**, required): the address emails come from. Use one
  you can read. Until it's set, the plan and apply workflows are skipped. Running Terraform by
  hand (only in an emergency, see "Where Terraform runs")? Put it in an untracked `infra/envs/dev/terraform.tfvars` (or `export
  TF_VAR_notify_from_email=...`): `notify_from_email = "hello@example.org"`.
- Optional Google sign-in (see step 4 for where the values come from): the repository **variable**
  `GOOGLE_CLIENT_ID` and the repository **secret** `GOOGLE_CLIENT_SECRET`. By hand, use
  `TF_VAR_google_client_id` and `TF_VAR_google_client_secret`. Terraform won't accept a client ID
  without a secret. The secret is only given to `terraform-apply` on `main`; the pull request plan
  uses a placeholder, so it shows a `client_secret` change on the Google provider, which is expected.
  Like any Terraform input it ends up in the (encrypted, private) state bucket.
- `cognito_domain_prefix` (optional): the sign-in address is `<prefix>.auth.eu-west-2.amazoncognito.com`
  and the prefix is unique across all of AWS. The default, `lets-clean-brum-dev`, fails the first
  apply if someone else already has it: set another prefix then.

**2. Verify the sender address in SES.** The first apply makes SES email a verification link to
`notify_from_email`. Click it, or no email can be sent. (Check the spam folder, and
**Amazon SES → Configuration → Identities** shows its status.)

**3. Move SES out of the sandbox.** A new SES account is in the *sandbox*. There SES also checks
the sending role's permission against each recipient's address, and the app's roles may only send
as `notify_from_email`, so **no app email is sent at all until production access is granted**:
sign-up confirmations, change and cancellation notices and reminders all fail with
`AccessDeniedException` in the logs. (Adding testers as SES identities doesn't help, because the
role's permissions still block them.) Open **Amazon SES → Account dashboard → Request production
access** in `eu-west-2` and explain the use (community clean-up notifications to people who
signed up, with unsubscribe links). Cognito's own account emails don't go through SES, so sign-up
verification and password resets work either way.

*Stopgap while you wait:* guests normally have to click an emailed link before they count, which
can't work in the sandbox. Set the repository variable `REQUIRE_GUEST_CONFIRMATION` to `false`
and run **Terraform apply** (Actions → Run workflow) and guests count at once and are sent
nothing. That also means **nobody has proved the address is theirs**, so anyone can put someone
else's email on a sign-up; later change and reminder emails would go to them. Once `aws sesv2
get-account` shows `ProductionAccessEnabled: true`, delete the variable (or set it to `true`)
and apply again. Sign-ups made in the meantime stay confirmed.

**4. (Optional) Google sign-in.** Without it people can still use email and password.
1. In the [Google Cloud console](https://console.cloud.google.com/), open **APIs & Services →
   OAuth consent screen** and set it up (external; the app name, support email and the
   `openid`, `email` and `profile` scopes).
2. **Credentials → Create credentials → OAuth client ID → Web application.** Under *Authorised
   JavaScript origins* add `https://<cognito domain>`. Under *Authorised redirect URIs* add
   `https://<cognito domain>/oauth2/idpresponse`. `<cognito domain>` is the `cognito_domain`
   output (e.g. `lets-clean-brum-dev.auth.eu-west-2.amazoncognito.com`). On a first apply it isn't
   known yet, but it's `<project>-<environment>` (or `cognito_domain_prefix`) followed by
   `.auth.eu-west-2.amazoncognito.com`.
3. Copy the client ID and secret into the settings from step 1. They're never written to a file
   or the repository.

**5. After the first apply, add the remaining repository variables** (Settings → Secrets and
variables → Actions). The first three rows should already be set from step 1:

| Name | Kind | Value |
|---|---|---|
| `NOTIFY_FROM_EMAIL` | variable | the sender address (needed before the first plan or apply) |
| `GOOGLE_CLIENT_ID` | variable | from the Google Cloud console (optional) |
| `GOOGLE_CLIENT_SECRET` | **secret** | from the Google Cloud console (optional) |
| `COGNITO_DOMAIN` | variable | `terraform -chdir=infra/envs/dev output -raw cognito_domain` |
| `COGNITO_CLIENT_ID` | variable | `terraform -chdir=infra/envs/dev output -raw cognito_app_client_id` |
| `CONTACT_EMAIL` | variable, optional | an address people can write to about their data. Shown on the privacy page; without it the page points to the collective's GitHub instead |
| `REMINDERS_FUNCTION_NAME` | variable, optional | `terraform ... output -raw reminders_function_name` (default `lets-clean-brum-dev-reminders`) |

The frontend build bakes `COGNITO_DOMAIN`, `COGNITO_CLIENT_ID` and `CONTACT_EMAIL` in, so re-run the
**Frontend deploy** workflow after setting them. **Backend deploy** now updates both the API and
reminders functions. Also run it once after the first apply: both functions start as a stand-in
that answers 503. (A merge that changes `backend/` and `infra/` runs both workflows at once; on
the very first one the reminders function may not exist yet, so Backend deploy warns and skips
it. Run Backend deploy again once the apply has finished.)

**6. Make someone a moderator.** Moderators can change the status of and delete any clean-up, and
use `/admin`. They need an account first (sign in once). Then:

```bash
aws cognito-idp admin-add-user-to-group \
  --user-pool-id "$(terraform -chdir=infra/envs/dev output -raw cognito_user_pool_id)" \
  --username "someone@example.org" \
  --group-name moderators
```

They sign out and in again to pick the group up. If they signed in with Google, their username is
a generated one that starts with `google_`: find it with `aws cognito-idp list-users`.

Accounts aren't linked: someone who signs up with a password and later uses "Continue with Google"
with the same email address becomes a second, separate user. Their sign-ups still match by email,
but `moderators` membership belongs to one user, so add each of a moderator's accounts to the group.

**Cost.** Cognito's Lite tier is free for the first 10,000 monthly active users signing in
directly or with Google, and Cognito sends its own verification and password-reset emails for
free, but Cognito's default email sending is capped at 50 a day, so a burst of sign-ups can use it up and delay verification and password-reset emails. For more, point the user pool's email configuration at the SES identity (not set up here). SES is about $0.10 per 1,000 emails. EventBridge Scheduler's free tier
(14 million invocations a month) covers the one daily run. The user pool and the Signups table have
deletion protection on (the Signups table's point-in-time recovery is billed per GB: pennies at this size); set `cognito_deletion_protection` or `signups_deletion_protection` to
`false` first to tear them down.

By default the user pool only lets the CloudFront site sign in. Local development uses fake dev
sign-in, so you only need `cognito_extra_callback_origins = ["http://localhost:5173"]` to try real
Cognito from a local frontend.

### Litter reports and photos

Reports (`/reports`) need the Reports table, the photos bucket, the `photos/*` CloudFront
behaviour and the API's new settings (`REPORTS_TABLE_NAME`, `PHOTO_STORAGE=s3`, `PHOTOS_BUCKET`,
`PHOTO_BASE_URL`, all set by `lambda.tf`). Deploy them together: **merge infra, backend and
frontend for reports at about the same time** (the apply creates the table and bucket, backend-deploy
ships the code, frontend-deploy ships the pages). The new API code without the table fails its
report calls, and the new pages without the API show errors.

**Order of operations.**
1. **Re-apply `infra/bootstrap` by hand, first.** The permissions boundary gained two S3
   statements for the photos bucket: `s3:GetObject/PutObject/DeleteObject` on its objects and
   `s3:ListBucket` on the bucket (without ListBucket, S3 answers a missing photo with 403 instead of
   404, which the API would turn into a 500). The CI roles' own policies already cover the new
   table, bucket and CloudFront changes (they match the `lets-clean-brum-dev-*` names, and
   CloudFront is allowed), and the plan role already reads all of them. **If you skip this step the
   apply still succeeds** (IAM accepts a role policy that goes beyond its boundary), but the
   boundary silently cuts the API's photo permissions and photo calls fail at runtime with
   AccessDenied. So check after the apply (below).
2. Merge. `terraform-apply` creates the table, bucket, origin access control and behaviour, and
   updates the Lambda (memory and settings). CloudFront takes a few minutes to deploy.
3. `backend-deploy` and `frontend-deploy` run for their own changes. The zip is about 33 MB (Pillow
   is the big new dependency), under Lambda's 50 MB limit for a direct upload, which is what the
   workflow and the commands above use. If it ever nears 50 MB, upload it through S3 instead.

**Check after the apply.** Confirm the boundary is the new one, and that the role may use the bucket
(or simply post a test report with a photo from the app):

```bash
ROLE=lets-clean-brum-dev-api-role
BUCKET=$(terraform -chdir=infra/envs/dev output -raw photos_bucket_name)
aws iam get-role --role-name "$ROLE" --query Role.PermissionsBoundary
aws iam simulate-principal-policy \
  --policy-source-arn "$(aws iam get-role --role-name "$ROLE" --query Role.Arn --output text)" \
  --action-names s3:PutObject s3:GetObject s3:DeleteObject --resource-arns "arn:aws:s3:::$BUCKET/staged/x.jpg" \
  --query 'EvaluationResults[].[EvalActionName,EvalDecision]' --output text
aws iam simulate-principal-policy \
  --policy-source-arn "$(aws iam get-role --role-name "$ROLE" --query Role.Arn --output text)" \
  --action-names s3:ListBucket --resource-arns "arn:aws:s3:::$BUCKET" \
  --query 'EvaluationResults[].[EvalActionName,EvalDecision]' --output text
```

Every decision should be `allowed` (`implicitDeny` means the bootstrap re-apply is missing).

**How photos flow.** The browser resizes a photo and sends it to the API (`POST /photos`), which
checks it, re-encodes it without location data and saves it as `staged/<id>.jpg`. Saving a
report copies it to `photos/<report_id>/<id>.jpg`. CloudFront serves `https://<site>/photos/...`
from the bucket, with `Cache-Control: public, max-age=3600` set by the API (the managed
`CachingOptimized` policy has a 1 second minimum TTL, so it respects that). Only `photos/*` is
readable through CloudFront; `staged/*` never is. The browser doesn't talk to S3 directly, so the
bucket needs no CORS. The API's request limit for uploads (about 4 MB) is under Lambda's 6 MB
request limit, including the base64 encoding API Gateway applies to multipart bodies.

**Cost.** Small at community scale. S3 storage is about $0.024 per GB a month (a photo is a few
hundred KB, so thousands of photos are pennies); requests and CloudFront's first 1 TB and 10 million
requests a month are free. The API Lambda now has 1024 MB (was 512) because resizing a photo peaks
at about 400 MB; Lambda bills memory times time, and a resize takes about a second, so this is
still inside the free tier (400,000 GB-seconds a month) at low traffic. The Reports table is
on-demand with point-in-time recovery: well under a penny a month. The photos bucket has no
versioning and isn't backed up (the table is).

**Moderation and urgent photo takedown.** Moderators can hide a report, delete a report or delete a
single photo from the app (`/admin`, or the report page). Hiding a report does **not** make its
photos private: they stay reachable by their unguessable addresses until deleted. Deleted photos
can still be served from CloudFront's cache (and people's browsers) for up to an hour. For
something that can't wait (abuse, a face, a house number):

```bash
# 1. Delete it: in the app, or directly (needs S3 access to the bucket).
BUCKET=$(terraform -chdir=infra/envs/dev output -raw photos_bucket_name)
aws s3 rm "s3://$BUCKET/photos/<report_id>/<photo_id>.jpg"      # one photo
aws s3 rm "s3://$BUCKET/photos/<report_id>/" --recursive         # all of a report's photos
# (Deleting directly leaves the report listing the photo: delete the photo or report in the app too.)

# 2. Clear it from CloudFront's cache straight away. The first 1,000 invalidation paths a month are free.
aws cloudfront create-invalidation \
  --distribution-id "$(terraform -chdir=infra/envs/dev output -raw cloudfront_distribution_id)" \
  --paths "/photos/<report_id>/*"
```

The API can't invalidate the cache itself (it has no CloudFront permission, on purpose), so this
step needs someone with AWS access.

### Privacy notice and account deletion

The site has a privacy notice at `/privacy` (linked from the footer, the sign-up panel and the
sign-in page) and a **Delete my account** button on `/my`. Three things for the owner:

- **Review the wording.** The notice is plain-English text in `frontend/src/pages/PrivacyPage.tsx`,
  written to describe what the app actually does (what's collected, who sees it, how long it's
  kept). It isn't legal advice: someone responsible for the collective should read it, change
  anything that isn't right, and update its "Last updated" date whenever it changes.
- **Set `CONTACT_EMAIL`** (optional repository variable, see step 5) so people can write to a real
  inbox about their data, then re-run **Frontend deploy**.
- **Check the ICO data protection fee.** UK organisations that handle personal data usually have to
  pay the ICO a fee unless an exemption applies; many not-for-profit organisations are exempt. The
  ICO's [self-assessment](https://ico.org.uk/for-organisations/data-protection-fee/data-protection-fee-self-assessment/)
  tells you which applies. (Not legal advice.)

Deleting an account lets the API call `cognito-idp:AdminDeleteUser` on the user pool. That permission
is in the Lambda role (`lambda.tf`) and in the permissions boundary in `infra/bootstrap`, so
**re-apply `infra/bootstrap` by hand before the next apply of `envs/dev`**, or the role change is
rejected. The CI roles' own deny on `cognito-idp:Admin*` stays: it limits what CI itself can call.
The app client's ID and access tokens last 30 minutes (refresh tokens keep people signed in),
because a deleted account's already-issued token stays valid until it expires. The role also gets
`dynamodb:Scan` on the Signups table, so sign-ups made under an older email
address can be found by account id.

### Delete a guest's data on request

The privacy notice promises to delete what we hold for a guest's email address if they ask.
First check the request really comes from that address (reply from it, or send a message to it
and ask them to answer). Then, with AWS CLI access to the account, in the Signups table (find the
real name in `terraform output` or the console; shown here as `lets-clean-brum-dev-signups`):

```bash
# 1. Find their sign-ups. The address is stored lower-case.
aws dynamodb query --region eu-west-2 \
  --table-name lets-clean-brum-dev-signups --index-name by_email \
  --key-condition-expression "email = :e" \
  --expression-attribute-values '{":e": {"S": "<their-address-in-lower-case>"}}' \
  --projection-expression "event_id, signup_id"

# 2. Delete each item it lists.
aws dynamodb delete-item --region eu-west-2 \
  --table-name lets-clean-brum-dev-signups \
  --key '{"event_id": {"S": "<event_id>"}, "signup_id": {"S": "<signup_id>"}}'
```

Run the query again to check it returns nothing, and tell the person. Point-in-time recovery
keeps backups for up to 35 days, as the privacy notice says; they can't be edited. People with an
account can delete everything themselves from `/my`.

### Recreating the Events table

To prove the table is fully defined in code (issue #8), turn deletion protection off, destroy just
the table, and create it again. This deletes every event in it. It needs `-target`, which the
workflow doesn't do, so it's a local run: follow "Where Terraform runs → In an emergency" (same
inputs as CI), and only do it when there's a real reason to.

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
VITE_API_BASE_URL="$(terraform -chdir=../infra/envs/dev output -raw api_url)" \
VITE_COGNITO_DOMAIN="$(terraform -chdir=../infra/envs/dev output -raw cognito_domain)" \
VITE_COGNITO_CLIENT_ID="$(terraform -chdir=../infra/envs/dev output -raw cognito_app_client_id)" \
npm run build
scripts/deploy.sh \
  "$(terraform -chdir=../infra/envs/dev output -raw web_bucket_name)" \
  "$(terraform -chdir=../infra/envs/dev output -raw cloudfront_distribution_id)"
```

`deploy.sh` caches the hashed files under `assets/` for a year and makes browsers re-check
`index.html` every time, then invalidates CloudFront so the new version shows straight away. The
**frontend-deploy** workflow (`.github/workflows/frontend-deploy.yml`) runs the checks, builds
with the API address from the `API_URL` repository variable (and the sign-in settings from `COGNITO_DOMAIN` and `COGNITO_CLIENT_ID`) and runs `deploy.sh` whenever a change
under `frontend/` reaches `main`. It needs the repository variables `AWS_ROLE_ARN`, `API_URL`, `COGNITO_DOMAIN`, `COGNITO_CLIENT_ID`,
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

### Place search

The meeting point box suggests places as people type, using Google's **Places API (New)**
(Autocomplete). The suggestions come through the API (`GET /locations/autocomplete`), so the key
stays on the server and is never sent to browsers. The box works without it: with no key it is a
plain text box. Each clean-up's "Open in Google Maps" link needs no key at all.

Locally nothing is needed: `aspire run` starts WireMock as a stand-in for Google (see
`wiremock/README.md`).

To switch it on in AWS:

1. In the [Google Cloud console](https://console.cloud.google.com/), pick or create a project with
   billing on, and enable **Places API (New)**. (The older "Places API" can't be enabled on new
   projects, and this app doesn't use it.)
2. **APIs & Services → Credentials → Create credentials → API key.** Under *API restrictions*
   choose *Restrict key* and tick only **Places API (New)**. Don't use *HTTP referrer* restrictions:
   the calls come from AWS, not a browser. Under **Quotas** set a daily cap on Autocomplete requests
   so a bug or abuse can't run up a bill, and add a billing budget alert.
3. In GitHub, **Settings → Secrets and variables → Actions → Secrets**, add `GOOGLE_PLACES_API_KEY`.
4. Run **Terraform apply** from the Actions tab (changing a secret doesn't start a run). It sets
   `PLACE_SEARCH=google` and the key on the API function only, and nothing on the reminders function.
5. Deploy the API code as usual. Then, signed in, type a meeting point on `/organise`.

To switch it off, delete the secret and apply again.

**Cost and limits.** Google bills per Autocomplete request beyond a monthly free allowance (check
Google's current pricing). The app only searches from three typed characters, waits 300 ms between
keystrokes, needs an account, and allows each person **300 searches a day** (then the box carries on
as plain text). The key is held in the API function's settings, like the Google sign-in secret, so
anyone who can read that function's configuration in AWS can read it.

### Custom domain

The site can live at its own address, e.g. **https://letscleanbrum.birminghamtechcollective.org**,
as well as the generated `*.cloudfront.net` one. The domain's DNS stays wherever it's managed now
(Cloudflare, the registrar, ...): there's no Route 53 hosted zone, so nothing extra to pay. The
certificate is free and AWS renews it each year by itself.

It's switched on in two steps, so an apply never sits waiting for DNS. In CI both settings are
repository variables (**Settings → Secrets and variables → Actions → Variables**). Changing a
variable doesn't start a run, so after each step run **Terraform apply** from the Actions tab
(**Run workflow**). Locally, put them in `terraform.tfvars` or pass `-var` instead.

0. **Re-apply the bootstrap by hand** (`cd infra/bootstrap && terraform apply`). The CI roles need
   permission to request and read the certificate, which earlier bootstraps didn't give them.

1. **Request the certificate.** Set `SITE_DOMAIN` to `letscleanbrum.birminghamtechcollective.org`
   (Terraform variable `site_domain`) and run the apply. Nothing visible changes yet. The
   `site_domain_dns_records` output, printed at the end of the apply's log, lists two CNAME
   records:

   | Purpose | Name (most DNS providers want just this part) | Value |
   |---|---|---|
   | Certificate check: AWS looks for it to issue the certificate, and again at each renewal. **Leave it in place.** | `_<random>.letscleanbrum` | `_<random>.acm-validations.aws.` |
   | The site | `letscleanbrum` | `d<id>.cloudfront.net.` |

   Add both where the domain's DNS is managed. The names end in the domain
   (`...birminghamtechcollective.org.`); most providers add that part themselves, so type only
   what comes before it. Some notes:

   - **Cloudflare:** set both records to **DNS only** (grey cloud), not Proxied. CloudFront has
     to see the requests itself, and ACM has to see the real record.
   - **CAA records:** if the domain has any (they say which authorities may issue certificates
     for it), one must allow Amazon: `0 issue "amazon.com"`. With no CAA records at all there's
     nothing to do.
   - Until step 2 the site's record leads to an error page from CloudFront. That's expected.

2. **Switch it on.** Within a few minutes to an hour of adding the records, the certificate is
   issued. Check with either of these:

   ```bash
   terraform -chdir=infra/envs/dev output -raw site_domain_certificate_status   # after an apply or refresh: ISSUED
   aws acm list-certificates --region us-east-1 \
     --query "CertificateSummaryList[?DomainName=='letscleanbrum.birminghamtechcollective.org'].Status"
   ```

   Then set `USE_SITE_DOMAIN` to `true` (Terraform variable `use_site_domain`) and run the apply.
   CloudFront answers on the domain with the certificate (TLS 1.2 or later, SNI), and the domain
   becomes the site's address: links in emails, photo addresses, CORS and the sign-in page's
   allowed return addresses. The `*.cloudfront.net` address keeps working (and can still sign in)
   so links already shared don't break. Distribution changes take a few minutes to reach every
   CloudFront edge. If the certificate isn't issued yet, the apply fails after 10 minutes and
   changes nothing: check the records and run it again.

Nothing in the frontend changes: it works out its own address from the browser, so there's no
need to rebuild it. Google sign-in doesn't change either (its redirect goes to the Cognito domain,
not the site), though you may want to update the home page and privacy policy links on Google's
consent screen to the new address.

Check it:

```bash
SITE=$(terraform -chdir=infra/envs/dev output -raw site_url)   # https://letscleanbrum.birminghamtechcollective.org
curl -sI "$SITE/" | head -1                  # HTTP/2 200
curl -sI "$SITE/events/anything" | head -1   # HTTP/2 200
```

To stop using the domain, set `USE_SITE_DOMAIN` back to `false` and apply. Clear `SITE_DOMAIN` too
(and apply again) to delete the certificate, then remove the two DNS records.

## Running Terraform from GitHub Actions

After the steps above, changes to `infra/envs/dev` don't need a laptop, and shouldn't use one
(see "Where Terraform runs"):

- **`terraform-plan.yml`** runs `terraform plan -lock=false` on every pull request that touches
  `infra/` and posts a summary as a comment (updated on each push). It only ever plans
  `infra/envs/dev`; `infra/bootstrap` stays manual.
- **`terraform-apply.yml`** runs `terraform apply` when a change to `infra/envs/dev` is merged to
  `main`.

**What they show in public.** The repository is public, and so are its pull request comments and
Actions logs. The AWS account ID and the sender address (`NOTIFY_FROM_EMAIL`) aren't secret, but the
workflows don't advertise them:

- The plan comment lists only the resources that change (`# aws_… will be updated in-place`) and
  the `Plan:` line, or the errors if the plan failed, never their attributes. The full plan is in
  the run's log.
- Each job first masks the account ID (from the role ARN) and the sender address, so GitHub shows
  them as `***` in every later step. The plan, the apply and `terraform output` also go through
  [`.github/scripts/redact.sh`](../.github/scripts/redact.sh), which swaps them for `<account-id>`
  and `<notify-from-email>`, plus any other account ID in an ARN and any email address. The comment
  is redacted the same way before it's posted (GitHub masks logs, not comments).
- One place still shows them: the header of the *Mask account details* step itself, because GitHub
  prints repository variables as they are. To hide that too, the role ARNs and the address would
  have to be secrets rather than variables.

Other IDs in the plan (CloudFront, API Gateway, Cognito) are left alone: the site's own code
contains them anyway.

They sign in to AWS with **OIDC**: GitHub gives each run a short-lived token, which AWS exchanges
for temporary credentials. No AWS keys are stored in GitHub. There are two roles, both made by the
bootstrap:

| Role | Used by | Who can assume it | Access |
|---|---|---|---|
| `lets-clean-brum-github-actions` | apply | runs on `main` only | manage `lets-clean-brum-dev-*` resources |
| `lets-clean-brum-github-actions-plan` | plan | pull requests in this repository (no forks) | read-only |

The roles recognise this repository by the `sub` claim in GitHub's token. The repository uses
GitHub's *immutable* subjects, `repo:<owner>@<owner id>/<name>@<repo id>:…`, so a renamed or
re-created repository can't take its place. The bootstrap's `github_oidc_subject_prefix` holds that
prefix. If a run fails with *Not authorized to perform sts:AssumeRoleWithWebIdentity*, compare it
with what GitHub sends:

```bash
gh api repos/Birmingham-Tech-Collective/lets-clean-brum/actions/oidc/customization/sub --jq .sub_claim_prefix
```

A fork or a copy of this repository has different IDs: set `github_oidc_subject_prefix` in
`terraform.tfvars` to whatever that command prints (with immutable subjects off it's
`repo:<owner>/<name>`), along with `github_repository`, and apply the bootstrap. Renaming the
repository or its owner changes the prefix too, so CI can't sign in until you update it and re-apply.

To switch them on:

1. Apply the bootstrap by hand (step 1). It also creates GitHub's identity provider in your
   account (set `create_github_oidc_provider = false` in `terraform.tfvars` if the account already
   has one) and the roles.
2. If `envs/dev` was applied before the permissions boundary existed (the Lambda's role gains
   `permissions_boundary`), the CI role can attach it itself, so no manual apply is needed.
3. In GitHub, go to **Settings → Secrets and variables → Actions → Variables** and add these
   repository *variables* (they aren't secret):

   | Variable | Value |
   |---|---|
   | `AWS_ROLE_ARN` | `terraform -chdir=infra/bootstrap output -raw github_actions_role_arn` |
   | `AWS_PLAN_ROLE_ARN` | `terraform -chdir=infra/bootstrap output -raw github_actions_plan_role_arn` |
   | `TF_STATE_BUCKET` | `terraform -chdir=infra/bootstrap output -raw state_bucket_name` |

   Then the account variables and secrets in "Accounts, sign-ups and emails" above and, if you
   want the site on its own domain, `SITE_DOMAIN` and `USE_SITE_DOMAIN` ("Custom domain" above).

Until `AWS_ROLE_ARN` and `AWS_PLAN_ROLE_ARN` are set, the AWS workflows are skipped, so the
repository works without an AWS account.

**What the apply role can do.** Only manage resources named `lets-clean-brum-dev-*`, read and write
`envs/` state in the state bucket, and manage CloudFront, API Gateway and Cognito user pools (their
IDs are generated, so they can't be narrowed by name), plus SES email identities (named after the
address) and ACM certificates in `us-east-1`, for the site's own domain. It can only create IAM roles that carry the
`lets-clean-brum-app-role-boundary` permissions boundary, which allows nothing beyond the app's
tables, sending email, starting the app's functions and writing logs, so a workflow can't hand itself more power. It can attach that boundary to an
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
