#!/usr/bin/env bash
# Upload a built frontend (dist/) to S3 and tell CloudFront to serve the new version.
#
#   VITE_API_BASE_URL=<api_url> npm run build
#   scripts/deploy.sh <web_bucket_name> <cloudfront_distribution_id>
#
# Used by hand in infra/README.md and by .github/workflows/frontend-deploy.yml.
set -euo pipefail

bucket=${1:?usage: deploy.sh <bucket> <distribution-id>}
distribution=${2:?usage: deploy.sh <bucket> <distribution-id>}
cd "$(dirname "$0")/.."
[[ -f dist/index.html ]] || { echo "No dist/index.html: run npm run build first" >&2; exit 1; }

# Vite puts a content hash in every file name under assets/, so those never change: cache for a year.
aws s3 sync dist/assets "s3://$bucket/assets" \
  --cache-control "public, max-age=31536000, immutable"

# Everything else (index.html, favicon) keeps its name between builds: browsers must check for a
# new version every time, so a deploy shows up straight away.
aws s3 sync dist "s3://$bucket" --exclude "assets/*" --delete \
  --cache-control "no-cache"

# Remove assets from older builds only after the new index.html is live, so a page that's
# already open can still load the files it references while the upload runs.
aws s3 sync dist/assets "s3://$bucket/assets" --delete \
  --cache-control "public, max-age=31536000, immutable"

aws cloudfront create-invalidation --distribution-id "$distribution" --paths "/*" \
  --query 'Invalidation.Id' --output text
