#!/usr/bin/env bash
# Filters Terraform's output for the public Actions logs: replaces the AWS account ID and the sender
# address with placeholders, then, in case anything else slips through, any account ID in an ARN and
# any email address. GitHub's own masking (see "Mask account details" in the Terraform workflows)
# only catches exact matches, so this is the backstop. Nothing it hides is secret.
#
#   terraform output | bash .github/scripts/redact.sh
#
# Needs ACCOUNT_ID and FROM_EMAIL in the environment (the "Mask account details" step sets them).
set -euo pipefail
: "${ACCOUNT_ID:?ACCOUNT_ID is not set (the Mask account details step sets it)}"
: "${FROM_EMAIL:?FROM_EMAIL is not set (the Mask account details step sets it)}"

exec perl -pe '
  BEGIN { $| = 1 }  # pass each line straight through, so a long apply still logs as it goes
  s/\Q$ENV{ACCOUNT_ID}\E/<account-id>/g;
  s/\Q$ENV{FROM_EMAIL}\E/<notify-from-email>/gi;
  s/(arn:aws[\w-]*:[\w-]*:[\w-]*:)\d{12}/$1<account-id>/g;
  s/[\w.%+-]+@[\w-]+(?:\.[\w-]+)+/<email>/g;
'
