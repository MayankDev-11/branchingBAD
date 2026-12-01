---
tags: [roottrace, importer, apple-health]
updated: 2026-12-01
---
# Apple Health importer (`backend/data/import_apple_health.py`)

Back to [[00 Home]]. 15 tests in `backend/tests/test_apple_health.py`.

## Use
```powershell
.venv\Scripts\python.exe -m backend.data.import_apple_health export.zip --detect
```
- Input is `export.zip` (Health app → Profile → Export All Health Data) or `export.xml`.
- CLI writes to PostgreSQL schema `rt_apple_cli`.
- Web upload (`POST /api/import/apple-health` on Data & help) writes to the signed-in user's own unified PostgreSQL schema (`rt_user_<hash>`), never `rt_demo`, runs `refresh_change_events()`, and immediately refreshes Data & help, Insights, and Graph in the UI.

## What it does
- Streams the file (`defusedxml` `iterparse`), handling only direct children of `<HealthData>`. Records nested in `<Correlation>` (food, blood pressure) duplicate top-level records and are ignored.
- Skips `<Me>` (DOB, sex, blood type) without reading it.
- `clean_source_name`: "Name's Apple Watch" → "Apple Watch". Handles ' ’ ʼ apostrophes.
- Stores only the file name (`export.xml`), never the folder path.
- Converts all times to IST (+05:30).
- Raw rows bulk-insert into `source_records` via `psycopg2.extras.execute_values` (`ON CONFLICT (id) DO NOTHING RETURNING 1`), keyed by SHA-256 id. `source_id = src_ah_<hash6 of device>`.
- Daily observations (currently 18 metrics):
  - **Core sleep / hydration / symptoms:** `sleep_min` (overlaps merged across devices, wake-up day), `lights_out` (first InBed/Asleep start after noon), `steps` (top device per day), `water_ml` (mL/L/cL/dL/fl_oz_us/cup_us), `caffeine_pm` (≥ 16:00 flag), `headache` (binary severity flag).
  - **Apple Watch activity sums (top device per day):** `active_energy_kcal`, `basal_energy_kcal`, `distance_km` (km/m/mi), `exercise_min`, `stand_min`, `flights_climbed`.
  - **Apple Watch vitals & measurements (daily mean):** `heart_rate_bpm`, `resting_hr_bpm`, `hrv_ms`, `audio_db`, `vo2_max`, `body_mass_kg` (kg/lb/g).
  - Not available from Apple Health: iOS Screen Time, mood.
- `data_quality` is 0.8 if any part was typed in by hand (`HKWasUserEntered=1` or source "Health"), else 1.0.
- Implausible values are kept in `observations` but **excluded with a reason** (per `PLAUSIBLE` bounds).
- A `(metric, date)` that already has an observation is skipped (Rule 5), so re-importing adds nothing.
- New ids continue after the highest existing number per prefix.

## Verified
- Dry-run on a real 138k-record `AppleExport.zip`: imported 96,577 raw records → 2,410 daily observations across 13 metrics in ~5.5s and detected 5 PELT change events in ~0.5s.
- Name, DOB and sex never appear anywhere in the DB dump (tested).
- Real exports are git-ignored: `export.zip`, `export.xml`, `export_cda.xml`, `apple_health_export/`.
