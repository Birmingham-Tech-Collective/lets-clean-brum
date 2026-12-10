"""The emails the app sends to people who've signed up. Plain text plus simple HTML."""

import logging
from concurrent.futures import ThreadPoolExecutor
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


MAX_PARALLEL_SENDS = 8


class AttendeeNotifications:
    def __init__(self, signups: SignupRepository, notifier: Notifier, site_url: str) -> None:
        self._signups = signups
        self._notifier = notifier
        self._site_url = site_url.rstrip("/")

    def attendees(self, event_id: str) -> list[Signup]:
        """Everyone who has confirmed they're coming. Unconfirmed sign-ups never get emails."""
        return [s for s in self._signups.list_for_event(event_id) if s.confirmed]

    def event_updated(self, event: Event, changes: list[Change], attendees: list[Signup]) -> None:
        lines = [f"{c.label}: {c.old} \u2192 {c.new}" for c in changes]
        self.deliver(
            [
                (
                    signup,
                    self._compose(
                        signup,
                        event,
                        subject=f"Updated: {event.title}",
                        intro=f"Something has changed for {event.title}:",
                        details=lines,
                        closing="Hope to see you there!",
                    ),
                )
                for signup in attendees
            ]
        )

    def event_cancelled(
        self, event: Event, attendees: list[Signup], reason: str | None = None
    ) -> None:
        sorry = f"Sorry, {event.title} has been cancelled"
        sorry += f" ({reason})." if reason else "."
        self.deliver(
            [
                (
                    signup,
                    self._compose(
                        signup,
                        event,
                        subject=f"Cancelled: {event.title}",
                        intro=sorry,
                        details=[],
                        closing=(
                            "Thanks for offering to help. Keep an eye on the site for the next one."
                        ),
                    ),
                )
                for signup in attendees
            ]
        )

    def happening_today(self, event: Event, signups: list[Signup]) -> list[Signup]:
        """Returns the sign-ups whose email couldn't be sent."""
        return self.deliver(
            [
                (
                    signup,
                    self._compose(
                        signup,
                        event,
                        subject=f"Today: {event.title}",
                        intro=f"{event.title} is happening today. See you there!",
                        details=[],
                        closing="Bring gloves if you have them, and wear sturdy shoes.",
                    ),
                )
                for signup in signups
            ]
        )

    def confirmation(self, event: Event, signup: Signup) -> bool:
        """Ask a guest to confirm. Returns whether the email went out."""
        link = f"{self._site_url}/confirm?token={signup.unsubscribe_token}"
        email = self._compose(
            signup,
            event,
            subject=f"Confirm you're coming to {event.title}",
            intro=(
                f"Someone (hopefully you) said you're coming to {event.title}. "
                "Please confirm, and we'll email you if anything changes and on the morning:"
            ),
            details=[],
            closing="If this wasn't you, ignore this email and nothing more will be sent.",
            action=("Confirm you're coming", link),
            unsubscribe=False,
        )
        return not self.deliver([(signup, email)])

    def deliver(self, emails: list[tuple[Signup, Email]]) -> list[Signup]:
        """Send each email, a few at a time. One failure never stops the others (or the change
        that triggered the emails). Returns the sign-ups that couldn't be emailed."""

        def send(pair: tuple[Signup, Email]) -> Signup | None:
            signup, email = pair
            try:
                self._notifier.send(email)
            except Exception:
                logger.exception("Couldn't email %s", signup.email)
                return signup
            return None

        if len(emails) <= 1:
            results = [send(pair) for pair in emails]
        else:
            with ThreadPoolExecutor(max_workers=min(MAX_PARALLEL_SENDS, len(emails))) as pool:
                results = list(pool.map(send, emails))
        return [signup for signup in results if signup is not None]

    def _compose(
        self,
        signup: Signup,
        event: Event,
        subject: str,
        intro: str,
        details: list[str],
        closing: str,
        action: tuple[str, str] | None = None,
        unsubscribe: bool = True,
    ) -> Email:
        link = f"{self._site_url}/events/{event.event_id}"
        unsubscribe_link = f"{self._site_url}/unsubscribe?token={signup.unsubscribe_token}"
        facts = [
            f"When: {format_when(event.date_time)}",
            f"Meet at: {event.location}",
            f"Details: {link}",
        ]
        text_lines = [f"Hi {signup.name},", "", intro, ""]
        if details:
            text_lines += [*details, ""]
        text_lines += facts
        if action:
            text_lines += ["", f"{action[0]}: {action[1]}"]
        text_lines += ["", closing]
        if unsubscribe:
            text_lines += ["", f"No longer coming? Unsubscribe: {unsubscribe_link}"]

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
        if action:
            html_parts.append(f'<p><a href="{escape(action[1])}">{escape(action[0])}</a></p>')
        html_parts.append(f"<p>{escape(closing)}</p>")
        if unsubscribe:
            html_parts.append(
                "<p><small>No longer coming? "
                f'<a href="{escape(unsubscribe_link)}">Unsubscribe</a></small></p>'
            )

        return Email(
            to=signup.email,
            subject=" ".join(subject.split()),  # one line, whatever the title holds
            text="\n".join(text_lines),
            html="\n".join(html_parts),
        )
