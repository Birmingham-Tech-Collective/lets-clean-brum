from datetime import datetime
from itertools import count
from zoneinfo import ZoneInfo

BIRMINGHAM = ZoneInfo("Europe/London")
NOW = datetime(2027, 1, 4, 9, 0, tzinfo=BIRMINGHAM)  # a Monday


class FakeClock:
    def __init__(self, now: datetime = NOW) -> None:
        self.current = now

    def now(self) -> datetime:
        return self.current


class SequentialIds:
    def __init__(self) -> None:
        self._counter = count(1)

    def new_id(self) -> str:
        return f"event-{next(self._counter)}"
