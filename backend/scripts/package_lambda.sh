#!/usr/bin/env bash
# Builds dist/lambda.zip: the app plus its runtime dependencies, for Lambda on arm64 (Graviton,
# cheaper than x86) with Python 3.12. Needs uv. manylinux_2_28 (glibc 2.28+, which the Amazon Linux
# 2023 runtime has) because Pillow no longer ships manylinux2014 wheels. Run from anywhere:
#   backend/scripts/package_lambda.sh
set -euo pipefail

cd "$(dirname "$0")/.."
rm -rf build dist
mkdir -p build dist

# Runtime dependencies only (no dev or OpenTelemetry groups), as Linux arm64 wheels.
uv export --frozen --no-default-groups --no-hashes --no-emit-project -o build/requirements.txt -q
uv pip install \
  --quiet \
  --target build/package \
  --python-version 3.12 \
  --python-platform aarch64-manylinux_2_28 \
  --only-binary :all: \
  -r build/requirements.txt

cp -r app lambda_handler.py build/package/
find build/package -name '__pycache__' -type d -prune -exec rm -rf {} +

(cd build/package && zip -qr9 ../../dist/lambda.zip .)
echo "Built backend/dist/lambda.zip ($(du -h dist/lambda.zip | cut -f1))"
