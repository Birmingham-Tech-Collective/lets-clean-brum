#!/usr/bin/env bash
# Upload a built frontend (dist/) to S3 and tell CloudFront to serve the new version.
#
#   VITE_API_BASE_URL=<api_url> npm run build
#   scripts/deploy.sh <web_bucket_name> <cloudfront_distribution_id>
#
# See "Deploying the frontend" in infra/README.md. Needs AWS credentials for the account.
set -euo pipefail

bucket=${1:?usage: deploy.sh <bucket> <distribution-id>}
distribution=${2:?usage: deploy.sh <bucket> <distribution-id>}
cd "$(dirname "$0")/.."
[[ -f dist/index.html ]] || { echo "No dist/index.html: run npm run build first" >&2; exit 1; }

# Vite puts a content hash in every file name under assets/, so those never change: cache for a
# year. Files from older builds are kept (no --delete): they're small, and a page that's already
# open in someone's browser may still ask for them.
aws s3 sync dist/assets "s3://$bucket/assets" \
  --cache-control "public, max-age=31536000, immutable"

# Everything else (index.html, favicon) keeps its name between builds: browsers must check for a
# new version every time, so a deploy shows up straight away. --delete removes top-level files no
# longer in the build; --exclude keeps it away from assets/ (excluded paths are never deleted).
aws s3 sync dist "s3://$bucket" --exclude "assets/*" --delete \
  --cache-control "no-cache"

aws cloudfront create-invalidation --distribution-id "$distribution" --paths "/*" \
  --query 'Invalidation.Id' --output text
