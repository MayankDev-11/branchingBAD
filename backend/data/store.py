"""Seeded demo store. Reset only the PostgreSQL demo schema."""
import threading
from contextlib import contextmanager
from datetime import date

from backend.analysis.series import days, to_date
from backend.analysis.state import refresh_state
from backend.data import generate_demo
from backend.data.db import connect, init_schema, user_health_store


class DemoStore:
    def __init__(self):
        self._lock = threading.RLock()
        self._ready = False
        self.clock: date = generate_demo.CLOCK_START

    @property
    def range_start(self) -> date:
        return generate_demo.DEMO_START

    def reset(self) -> None:
        with self._lock:
            conn = connect("demo")
            try:
                generate_demo.init_schema(conn)
                conn.execute("TRUNCATE source_records, observations, notes, change_events, branches, "
                             "hypotheses, experiments, evidence, knowledge RESTART IDENTITY")
                generate_demo.build(conn)
                conn.commit()
            finally:
                conn.close()
            self.clock = generate_demo.CLOCK_START
            self._ready = True

    @contextmanager
    def connection(self):
        with self._lock:
            if not self._ready:
                self.reset()
            conn = connect("demo")
            try:
                yield conn
                conn.commit()
            except Exception:
                conn.rollback()
                raise
            finally:
                conn.close()

    def advance(self, n_days: int) -> date:
        """Move the clock forward (never past the last generated day) and update derived data."""
        with self.connection() as conn:
            self.clock = min(self.clock + days(n_days), generate_demo.DEMO_END)
            refresh_state(conn, self.clock)
        return self.clock


store = DemoStore()


@contextmanager
def health_connection(user=None):
    """Yield (conn, clock, range_start) for either the Judge Demo or a real user's own schema."""
    if user is None or user.is_demo:
        with store.connection() as conn:
            yield conn, store.clock, store.range_start
        return

    conn = connect(user_health_store(user.id))
    try:
        init_schema(conn)
        row = conn.execute("SELECT MIN(date) AS first_date, MAX(date) AS last_date FROM observations").fetchone()
        if row and row["first_date"] and row["last_date"]:
            range_start = to_date(row["first_date"])
            clock = to_date(row["last_date"])
        else:
            today = date.today()
            range_start = clock = today
        yield conn, clock, range_start
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()
