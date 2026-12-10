# The dev environment. Resources are added issue by issue:
#   #8  DynamoDB Events table (dynamodb.tf)
#   #9  Lambda (FastAPI via Mangum) + API Gateway HTTP API (lambda.tf)
#   #10 S3 + CloudFront for the frontend

locals {
  name_prefix = "${var.project}-${var.environment}"
}
