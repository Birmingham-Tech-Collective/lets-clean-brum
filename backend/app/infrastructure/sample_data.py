"""Sample clean-ups for mock mode, dated relative to now so they always look current."""

from datetime import UTC, datetime, timedelta

from app.domain import Event, EventStatus


def _next_saturday(now: datetime) -> datetime:
    days = (5 - now.weekday()) % 7 or 7
    return (now + timedelta(days=days)).replace(hour=10, minute=0, second=0, microsecond=0)


def sample_events(now: datetime) -> list[Event]:
    saturday = _next_saturday(now)
    created = (now - timedelta(days=3)).astimezone(UTC).isoformat(timespec="seconds")

    def at(delta: timedelta, hour: int = 10) -> str:
        return (saturday + delta).replace(hour=hour).isoformat(timespec="minutes")[:16]

    rows = [
        (
            "Cannon Hill Park monthly litter pick",
            "Cannon Hill Park, main gate by the tennis courts",
            at(timedelta(0)),
            EventStatus.UPCOMING,
            "Friends of Cannon Hill Park monthly pick. Lasts about 2 hours.\n"
            "Gloves, grabbers and bags provided. Wear sturdy shoes.",
        ),
        (
            "Digbeth canal towpath clean-up",
            "Typhoo Wharf steps, Digbeth B9",
            at(timedelta(days=1), 11),
            EventStatus.UPCOMING,
            "Clearing the towpath between Typhoo Wharf and Curzon Street. About 90 minutes.\n"
            "Bring water and a hat. Hi-vis vests provided.",
        ),
        (
            "Kings Heath high street tidy",
            "Outside Kings Heath library, High Street B14",
            at(timedelta(days=7), 9),
            EventStatus.UPCOMING,
            "Quick hour along the high street before the shops open. Bring gloves if you can.",
        ),
        (
            "Sutton Park Banners Gate pick",
            "Banners Gate car park, Sutton Coldfield B73",
            at(timedelta(days=21)),
            EventStatus.UPCOMING,
            "A longer pick around the woodland paths, roughly 3 hours. Bring a packed lunch.",
        ),
        (
            "Lickey Hills visitor centre sweep",
            "Lickey Hills Country Park visitor centre, B45",
            at(timedelta(days=14)),
            EventStatus.CANCELLED,
            "Cancelled because of the weather warning. We'll post a new date soon.",
        ),
        (
            "Selly Oak park clear-up",
            "Selly Oak Park, Gibbins Road entrance B29",
            at(timedelta(days=-14)),
            EventStatus.COMPLETED,
            "Thanks to the 14 people who came. We filled 22 bags.",
        ),
    ]
    return [
        Event(
            event_id=f"sample-{index}",
            title=title,
            description=description,
            location=location,
            date_time=date_time,
            status=status,
            created_at=created,
            # Matches the dev sign-in "organiser" user, so mock mode has events to edit.
            organiser_id="dev-organiser",
            organiser_name="Olivia Organiser",
        )
        for index, (title, location, date_time, status, description) in enumerate(rows, start=1)
    ]
