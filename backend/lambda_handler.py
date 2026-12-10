"""AWS Lambda entry points. Two functions share this package:

- `handler`: Mangum turns API Gateway HTTP API events into ASGI requests for FastAPI.
- `reminders_handler`: run each morning by EventBridge Scheduler to email today's attendees.

Settings come from environment variables that Terraform sets (EVENTS_TABLE_NAME,
REPOSITORY_BACKEND, CORS_ALLOW_ORIGINS, ...).
"""

import logging
from typing import Any

from mangum import Mangum

from app.main import app

logger = logging.getLogger(__name__)

# FastAPI has no start-up or shutdown hooks here, so skip the ASGI lifespan protocol.
handler = Mangum(app, lifespan="off")


def reminders_handler(event: dict[str, Any], context: Any) -> dict[str, int]:
    """Email everyone signed up to an upcoming clean-up that happens today (Europe/London)."""
    sent = app.state.container.send_today_reminders.execute()
    logger.info("Sent %d reminder emails", sent)
    return {"sent": sent}
