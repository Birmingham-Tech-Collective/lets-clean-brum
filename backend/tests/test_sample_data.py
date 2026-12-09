from app.infrastructure.sample_data import sample_events
from tests.fakes import NOW


def test_sample_data_covers_every_status_and_is_well_formed():
    events = sample_events(NOW)
    assert {e.status.value for e in events} == {"upcoming", "cancelled", "completed"}
    assert len({e.event_id for e in events}) == len(events)
    assert all(len(e.date_time) == 16 for e in events)
    assert events[0].date_time == "2027-01-09T10:00"  # next Saturday after Monday 4 Jan
