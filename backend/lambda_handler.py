"""AWS Lambda entry point: Mangum turns API Gateway HTTP API events into ASGI requests for FastAPI.

The Lambda's handler setting is `lambda_handler.handler`. Settings come from environment
variables that Terraform sets (EVENTS_TABLE_NAME, REPOSITORY_BACKEND, CORS_ALLOW_ORIGINS, ...).
"""

from mangum import Mangum

from app.main import app

# FastAPI has no start-up or shutdown hooks here, so skip the ASGI lifespan protocol.
handler = Mangum(app, lifespan="off")
