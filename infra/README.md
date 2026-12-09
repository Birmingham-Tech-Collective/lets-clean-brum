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

You need the [AWS CLI](https://aws.amazon.com/cli/) signed in to the account that will pay for
this (see [Docs/spec.md § 11](../Docs/spec.md#11-open-questions-to-settle-before-starting)), and
Terraform 1.10 or later.

```bash
cd infra/bootstrap
cp terraform.tfvars.example terraform.tfvars   # then put your email address in it
terraform init
terraform apply
```

This creates:

- **The state bucket** `lets-clean-brum-tfstate-<account id>`: private, versioned, encrypted,
  HTTPS-only, with old versions expiring after 90 days. Locking uses S3 lock files
  (`use_lockfile`), so there's no DynamoDB lock table to pay for.
- **A monthly budget** (default $5) that emails you at 80% of actual spend and when the forecast
  passes 100%. AWS sends a confirmation email to each address first: click the link in it.

The bootstrap's own state stays in `infra/bootstrap/terraform.tfstate` on your machine (it's
gitignored). Keep it somewhere safe. If you'd rather keep it in the bucket too, add a
`backend "s3"` block with `key = "bootstrap/terraform.tfstate"` to `versions.tf` and run
`terraform init -migrate-state`.

## 2. Initialise an environment

```bash
cd infra/envs/dev
terraform init -backend-config="bucket=$(terraform -chdir=../../bootstrap output -raw state_bucket_name)"
terraform plan
```

## Checking changes without AWS

CI runs `terraform fmt -check` and `terraform init -backend=false && terraform validate` on every
pull request. Neither needs AWS credentials. To do the same locally:

```bash
terraform -chdir=infra/envs/dev init -backend=false
terraform -chdir=infra/envs/dev validate
```
