"""The notifier adapters."""

import logging
import smtplib
from unittest.mock import MagicMock

from app.application.ports import Email
from app.infrastructure.notifiers import (
    InMemoryNotifier,
    LoggingNotifier,
    SesNotifier,
    SmtpNotifier,
)

EMAIL = Email(
    to="gail@example.org",
    subject="Today: Canal pick",
    text="See you there!",
    html="<p>See you there!</p>",
)


def test_in_memory_notifier_records_emails():
    notifier = InMemoryNotifier()
    notifier.send(EMAIL)
    assert notifier.sent == [EMAIL]


def test_logging_notifier_logs_instead_of_sending(caplog):
    with caplog.at_level(logging.INFO):
        LoggingNotifier().send(EMAIL)
    assert "gail@example.org" in caplog.text
    assert "Today: Canal pick" in caplog.text
    assert "See you there!" in caplog.text


def test_logging_notifier_is_visible_where_nothing_has_set_up_logging(monkeypatch, capsys):
    """Under uvicorn the root logger has no handler, so the app's INFO lines used to vanish and
    mock mode silently dropped every email."""
    root = logging.getLogger()
    app_logger = logging.getLogger("app.infrastructure.notifiers")
    monkeypatch.setattr(root, "handlers", [])
    monkeypatch.setattr(app_logger, "handlers", [])
    monkeypatch.setattr(app_logger, "level", logging.NOTSET)

    LoggingNotifier().send(EMAIL)

    assert "gail@example.org" in capsys.readouterr().err


def test_smtp_notifier_sends_a_multipart_message(monkeypatch):
    smtp = MagicMock()
    smtp_class = MagicMock()
    smtp_class.return_value.__enter__.return_value = smtp
    monkeypatch.setattr(smtplib, "SMTP", smtp_class)

    SmtpNotifier("localhost", 1025, "hello@clean.example").send(EMAIL)

    assert smtp_class.call_args.args == ("localhost", 1025)
    [message] = (call.args[0] for call in smtp.send_message.call_args_list)
    assert message["From"] == "hello@clean.example"
    assert message["To"] == "gail@example.org"
    assert message["Subject"] == "Today: Canal pick"
    assert message.get_body(("plain",)).get_content().strip() == "See you there!"
    assert message.get_body(("html",)).get_content().strip() == "<p>See you there!</p>"


def test_smtp_notifier_delivers_to_a_real_local_server():
    """An in-process SMTP server (what Mailpit is) receives the message."""
    import socketserver
    import threading

    received: list[bytes] = []

    class Handler(socketserver.StreamRequestHandler):
        def handle(self):
            self.wfile.write(b"220 test\r\n")
            data = False
            for raw in self.rfile:
                line = raw.rstrip(b"\r\n")
                if data:
                    if line == b".":
                        data = False
                        self.wfile.write(b"250 ok\r\n")
                    else:
                        received.append(line)
                elif line.upper().startswith(b"DATA"):
                    data = True
                    self.wfile.write(b"354 go\r\n")
                elif line.upper().startswith(b"QUIT"):
                    self.wfile.write(b"221 bye\r\n")
                    return
                elif line.upper().startswith(b"EHLO"):
                    self.wfile.write(b"250 hello\r\n")
                else:
                    self.wfile.write(b"250 ok\r\n")

    with socketserver.TCPServer(("127.0.0.1", 0), Handler) as server:
        threading.Thread(target=server.handle_request, daemon=True).start()
        SmtpNotifier("127.0.0.1", server.server_address[1], "hello@clean.example").send(EMAIL)

    body = b"\n".join(received)
    assert b"Subject: Today: Canal pick" in body
    assert b"To: gail@example.org" in body


def test_ses_notifier_calls_sesv2_send_email():
    client = MagicMock()
    SesNotifier("hello@clean.example", "eu-west-2", client=client).send(EMAIL)

    client.send_email.assert_called_once_with(
        FromEmailAddress="hello@clean.example",
        Destination={"ToAddresses": ["gail@example.org"]},
        Content={
            "Simple": {
                "Subject": {"Data": "Today: Canal pick", "Charset": "UTF-8"},
                "Body": {
                    "Text": {"Data": "See you there!", "Charset": "UTF-8"},
                    "Html": {"Data": "<p>See you there!</p>", "Charset": "UTF-8"},
                },
            }
        },
    )
