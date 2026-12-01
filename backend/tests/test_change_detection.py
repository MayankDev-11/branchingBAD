"""Unit and regression tests for change_detection.detect_changes."""

import numpy as np
import pandas as pd
import pytest

from backend.analysis.change_detection import detect_changes


def _daily(values, start: str = "2026-01-01") -> pd.Series:
    return pd.Series(values, index=pd.date_range(start, periods=len(values), freq="D"), dtype=float)


@pytest.mark.parametrize("seed", [8, 17])
def test_noisy_sleep_70min_drop_with_18min_noise_is_detected(seed: int):
    """Regression: a 70-min drop with 18-min nightly wearable noise used to miss
    because early flagged nights inflated the rolling MAD before 5 of 7 days could flag.
    """
    rng = np.random.default_rng(seed)
    pre = list(430 + rng.normal(0, 18, 30))
    post = list(360 + rng.normal(0, 18, 10))
    events = detect_changes(_daily(pre + post))

    assert len(events) == 1
    ev = events[0]
    assert ev["delta"] < -40
    # Start pinned within a few days of the true shift at day 31 (2026-01-31).
    true_start = pd.Timestamp("2026-01-31")
    assert abs((ev["date"] - true_start).days) <= 3


@pytest.mark.parametrize("seed", [9, 12, 14, 17])
def test_noisy_sleep_70min_drop_after_14_day_baseline(seed: int):
    """Regression: 70-min sleep drop with 18-min nightly noise after a 14-day baseline."""
    rng = np.random.default_rng(seed)
    pre = list(430 + rng.normal(0, 18, 14))
    post = list(360 + rng.normal(0, 18, 10))
    events = detect_changes(_daily(pre + post))

    assert len(events) == 1
    assert events[0]["delta"] < -35


@pytest.mark.parametrize("seed", range(20))
def test_plain_noise_produces_no_false_positives(seed: int):
    rng = np.random.default_rng(seed)
    assert detect_changes(_daily(430 + rng.normal(0, 12, 90))) == []


def test_upward_noisy_shift_is_detected():
    rng = np.random.default_rng(4)
    pre = list(60 + rng.normal(0, 2.5, 30))
    post = list(70 + rng.normal(0, 2.5, 12))
    events = detect_changes(_daily(pre + post))

    assert len(events) == 1
    assert events[0]["delta"] > 5


def test_single_outlier_does_not_trigger():
    values = [430.0 + (i % 3) for i in range(50)]
    values[30] = 290.0
    assert detect_changes(_daily(values)) == []


def test_cooldown_prevents_duplicate_alarms_after_step():
    rng = np.random.default_rng(3)
    pre = list(430 + rng.normal(0, 10, 35))
    post = list(360 + rng.normal(0, 10, 35))
    assert len(detect_changes(_daily(pre + post))) == 1
