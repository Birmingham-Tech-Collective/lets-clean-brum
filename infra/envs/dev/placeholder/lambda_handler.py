"""Stand-in code so Terraform can create the Lambda before the real app is deployed.

The real code is uploaded by backend/scripts/package_lambda.sh + `aws lambda update-function-code`,
or by the backend-deploy GitHub Actions workflow. Terraform ignores code changes after creation.
"""

import json


def handler(event, context):
    return {
        "statusCode": 503,
        "headers": {"content-type": "application/json"},
        "body": json.dumps({"detail": "The API hasn't been deployed yet"}),
    }
