#!/usr/bin/env bash
# Filters Terraform's output for the public Actions logs: replaces the AWS account ID and the sender
# address with placeholders, then, in case anything else slips through, any account ID in an ARN and
# any email address. GitHub's own masking (the MASK_* secrets in the Terraform workflows) only
# catches exact matches, so this is the backstop. Nothing it hides is secret.
#
#   terraform output | bash .github/scripts/redact.sh
#
# Needs MASK_ACCOUNT_ID and MASK_FROM_EMAIL in the environment (the workflows set them at job level).
set -euo pipefail
: "${MASK_ACCOUNT_ID:?MASK_ACCOUNT_ID is not set (set the AWS_ACCOUNT_ID repository secret)}"
: "${MASK_FROM_EMAIL:?MASK_FROM_EMAIL is not set (set the NOTIFY_FROM_EMAIL repository secret)}"

exec perl -pe '
  BEGIN { $| = 1 }  # pass each line straight through, so a long apply still logs as it goes
  s/\Q$ENV{MASK_ACCOUNT_ID}\E/<account-id>/g;
  s/\Q$ENV{MASK_FROM_EMAIL}\E/<notify-from-email>/gi;
  s/(arn:aws[\w-]*:[\w-]*:[\w-]*:)\d{12}/$1<account-id>/g;
  s/[\w.%+-]+@[\w-]+(?:\.[\w-]+)+/<email>/g;
'
