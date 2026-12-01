---
tags: [roottrace, analysis]
---
# Analysis algorithms (all Python, no AI)

Back to [[00 Home]]

## Baselines (`baselines.py`)
- "Your normal" is the median and MAD of the **30 days before** the date. There's no baseline with fewer than 7 readings.
- `respect_changes=True`: after a change event, the window starts at the change date (the "new normal").

## Change detection (`change_detection.py`)
1. Each day, compare it with the median of the 30 days before it (or since the last change).
2. A day is **flagged** if |value − median| > 2 × (1.4826 × MAD). The 1.4826 scale makes MAD match an SD; the raw MAD gave false alarms.
3. A change **fires** when ≥5 of the last 7 days are flagged in the same direction.
4. **ruptures PELT** (l2, min_size 2, pen = 3·log(n)·σ²) pins the start date. It picks the breakpoint within 13 days nearest the first flagged day, falling back to that first flagged day.
5. Delta = median of the first 10 days of the new level − baseline median. The shift must be > 0.5 SD.
6. A 14-day cooldown follows, and the baseline resets to the change start, so a level that stays down doesn't alarm again.
7. `refresh_change_events`: trunk metrics are numbered first (ce_1...), in date order. A change only *suggests* a branch; it never opens one.

Tested: a planted drop is detected and pinned, 20 noise seeds give no false alarm, one odd day is ignored, 7 days of baseline are needed, cooldown works, and the demo finds 3 Nov at −47.

## Pattern finder (`patterns.py`, via `state.branch_patterns`)
- For each hypothesis: of n outcome days (e.g. headache days), k had the exposure (night < 6 h, lag 0). Of m control days, j had it.
- **confidence = max(0, round(100 · (k/n − j/m)))**. Hypotheses are ranked by confidence.
- Claims need at least 10 days in the window and at least 3 outcome days; otherwise the answer is "not enough data". Every claim cites observation ids. The main claim is always included, even when k = 0.
- `summarize_metric(conn, metric, start, end)` gives count, mean, median, min, max and record_ids, with a warning if data is thin. `compare_periods` gives change_median etc.

## Experiments (`experiments.py`)
- Criterion kinds: `count_days` (metric op threshold on ≥ min_days), `mean_above`, `mean_change`.
- Adherence rule, e.g. `lights_out <= 690`.
- Result:
  - `supported` or `not_supported`.
  - `insufficient_data` if adherence < 70% or fewer than 7 days have elapsed.
- **Lock** only before start_date; afterwards the route returns 409. Locking freezes the baseline; locking twice changes nothing.
- `conclude_finished(conn, clock)` scores finished experiments, sets the branch to concluded with end_date, and inserts knowledge. The wording comes from knowledge_template, and every number comes from Python.
