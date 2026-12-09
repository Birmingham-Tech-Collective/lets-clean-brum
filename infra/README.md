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

To prove the table is fully defined in code (issue #8), turn deletion protection off, destroy just
the table, and create it again. This deletes every event in it.

```bash
cd infra/envs/dev
terraform apply   -var events_deletion_protection=false -target=aws_dynamodb_table.events
terraform destroy -var events_deletion_protection=false -target=aws_dynamodb_table.events
terraform apply   # recreates the table, with deletion protection back on
```

## Checking changes without AWS

CI runs `terraform fmt -check` and `terraform init -backend=false && terraform validate` on every
pull request. Neither needs AWS credentials. To do the same locally:

```bash
terraform -chdir=infra/envs/dev init -backend=false
terraform -chdir=infra/envs/dev validate
```
