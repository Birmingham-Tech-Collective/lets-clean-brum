"""The emails the app sends to people who've signed up. Plain text plus simple HTML."""

import logging
from dataclasses import dataclass
from datetime import datetime
from html import escape

from app.application.ports import Email, Notifier, SignupRepository
from app.domain import Event, Signup

logger = logging.getLogger(__name__)


@dataclass(frozen=True, slots=True)
class Change:
    """One thing that changed about an event, shown as "label: old -> new"."""

    label: str
    old: str
    new: str


def format_when(date_time: str) -> str:
    """'2027-01-09T10:00' -> 'Sat 9 Jan, 10:00'."""
    when = datetime.fromisoformat(date_time)
    return f"{when:%a} {when.day} {when:%b}, {when:%H:%M}"


class AttendeeNotifications:
    def __init__(self, signups: SignupRepository, notifier: Notifier, site_url: str) -> None:
        self._signups = signups
        self._notifier = notifier
        self._site_url = site_url.rstrip("/")

    def event_updated(self, event: Event, changes: list[Change]) -> None:
        lines = [f"{c.label}: {c.old} → {c.new}" for c in changes]
        intro = f"Something has changed for {event.title}:"
        self._send_to_attendees(
            event,
            subject=f"Updated: {event.title}",
            intro=intro,
            details=lines,
            closing="Hope to see you there!",
        )

    def event_cancelled(self, event: Event) -> None:
        self._send_to_attendees(
            event,
            subject=f"Cancelled: {event.title}",
            intro=f"Sorry, {event.title} has been cancelled.",
            details=[],
            closing="Thanks for offering to help. Keep an eye on the site for the next one.",
        )

    def happening_today(self, event: Event, signup: Signup) -> None:
        self._send(
            signup,
            event,
            subject=f"Today: {event.title}",
            intro=f"{event.title} is happening today. See you there!",
            details=[],
            closing="Bring gloves if you have them, and wear sturdy shoes.",
        )

    def _send_to_attendees(
        self, event: Event, subject: str, intro: str, details: list[str], closing: str
    ) -> None:
        for signup in self._signups.list_for_event(event.event_id):
            try:
                self._send(signup, event, subject, intro, details, closing)
            except Exception:
                # A broken mail server must not stop the edit itself, or the other recipients.
                logger.exception("Couldn't email %s about event %s", signup.email, event.event_id)

    def _send(
        self,
        signup: Signup,
        event: Event,
        subject: str,
        intro: str,
        details: list[str],
        closing: str,
    ) -> None:
        link = f"{self._site_url}/events/{event.event_id}"
        unsubscribe = f"{self._site_url}/unsubscribe?token={signup.unsubscribe_token}"
        facts = [
            f"When: {format_when(event.date_time)}",
            f"Meet at: {event.location}",
            f"Details: {link}",
        ]
        text_lines = [f"Hi {signup.name},", "", intro, ""]
        if details:
            text_lines += [*details, ""]
        text_lines += [*facts, "", closing, "", f"No longer coming? Unsubscribe: {unsubscribe}"]

        html_parts = [f"<p>Hi {escape(signup.name)},</p>", f"<p>{escape(intro)}</p>"]
        if details:
            items = "".join(f"<li>{escape(line)}</li>" for line in details)
            html_parts.append(f"<ul>{items}</ul>")
        html_parts.append(
            "<ul>"
            f"<li>When: {escape(format_when(event.date_time))}</li>"
            f"<li>Meet at: {escape(event.location)}</li>"
            f'<li><a href="{escape(link)}">View the clean-up</a></li>'
            "</ul>"
        )
        html_parts.append(f"<p>{escape(closing)}</p>")
        html_parts.append(
            "<p><small>No longer coming? "
            f'<a href="{escape(unsubscribe)}">Unsubscribe</a></small></p>'
        )

        self._notifier.send(
            Email(
                to=signup.email,
                subject=" ".join(subject.split()),  # one line, whatever the title holds
                text="\n".join(text_lines),
                html="\n".join(html_parts),
            )
        )
