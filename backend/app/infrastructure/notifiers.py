"""Notifier adapters: SES in AWS, SMTP (Mailpit) for local Docker mode, and log/in-memory ones."""

import logging
import smtplib
from email.message import EmailMessage
from typing import Any

import boto3

from app.application.ports import Email

logger = logging.getLogger(__name__)


class LoggingNotifier:
    """Writes each email to the log instead of sending it. Mock mode uses this."""

    def __init__(self) -> None:
        # Under uvicorn nothing sets up the app's own loggers, so these INFO lines would never be
        # shown and every email would vanish. Where logging is already set up (AWS, tests) this
        # does nothing.
        if not logging.getLogger().handlers and not logger.handlers:
            handler = logging.StreamHandler()
            handler.setFormatter(logging.Formatter("INFO:     %(message)s"))
            logger.addHandler(handler)
            logger.setLevel(logging.INFO)

    def send(self, email: Email) -> None:
        logger.info("Email to %s: %s\n%s", email.to, email.subject, email.text)


class InMemoryNotifier:
    """Remembers what would have been sent. For tests."""

    def __init__(self) -> None:
        self.sent: list[Email] = []

    def send(self, email: Email) -> None:
        self.sent.append(email)


class SmtpNotifier:
    """Plain SMTP with no login or TLS: for a local Mailpit container, not for the internet."""

    def __init__(self, host: str, port: int, from_email: str) -> None:
        self._host = host
        self._port = port
        self._from_email = from_email

    def send(self, email: Email) -> None:
        message = EmailMessage()
        message["From"] = self._from_email
        message["To"] = email.to
        message["Subject"] = email.subject
        message.set_content(email.text)
        message.add_alternative(email.html, subtype="html")
        with smtplib.SMTP(self._host, self._port, timeout=10) as smtp:
            smtp.send_message(message)


class SesNotifier:
    """Amazon SES (v2 API). In the SES sandbox, both addresses must be verified."""

    def __init__(self, from_email: str, region: str, client: Any = None) -> None:
        self._from_email = from_email
        self._client = client or boto3.client("sesv2", region_name=region)

    def send(self, email: Email) -> None:
        self._client.send_email(
            FromEmailAddress=self._from_email,
            Destination={"ToAddresses": [email.to]},
            Content={
                "Simple": {
                    "Subject": {"Data": email.subject, "Charset": "UTF-8"},
                    "Body": {
                        "Text": {"Data": email.text, "Charset": "UTF-8"},
                        "Html": {"Data": email.html, "Charset": "UTF-8"},
                    },
                }
            },
        )
