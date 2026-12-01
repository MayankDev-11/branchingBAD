---
tags: [roottrace, importer, apple-health]
---
# Apple Health importer (`backend/data/import_apple_health.py`)

Back to [[00 Home]]. Commit `fe06cd1`; 14 tests in `backend/tests/test_apple_health.py`.

## Use
```powershell
.venv\Scripts\python.exe -m backend.data.import_apple_health export.zip --db backend/data/apple_health.db --detect
```
- Input is `export.zip` (Health app → Profile → Export All Health Data) or `export.xml`.
- It writes to its own DB, never the demo one. `--detect` runs change detection and prints events.
- It also has an upload route, `POST /api/import/apple-health` (Data & help page).

## What it does
- Streams the file (defusedxml `iterparse`), handling only direct children of `<HealthData>`. Records nested in `<Correlation>` (food, blood pressure) duplicate top-level records and are ignored.
- Skips `<Me>` (DOB, sex, blood type) without reading it.
- `clean_source_name`: "Parikshit's Apple Watch" → "Apple Watch". It handles ' ’ ʼ apostrophes.
- Stores only the file name, never the folder path.
- Converts all times to IST (+05:30).
- Raw rows go to source_records with `INSERT OR IGNORE`, keyed by a SHA-256 id. `source_id = src_ah_<hash6 of device>`.
- Daily observations:

  | Metric | How each day's value is made |
  |---|---|
  | `sleep_min` | Asleep* segments, overlaps merged across devices. The night belongs to its wake-up day: start − 12 h gives the evening, plus 1 day. "Awake" segments are skipped. |
  | `lights_out` | First InBed start of the night (falls back to the first Asleep start), as minutes after noon |
  | `steps` | Per-device daily sum; keeps the device with the most steps, never phone + watch added together |
  | `water_ml` | Daily sum; units mL, L, cL, dL, fl_oz_us, cup_us |
  | `caffeine_pm` | 1 if any caffeine ≥ 16:00 that day, else 0, only on days that have caffeine logged |
  | `headache` | 1 if any severity present, 0 for NotPresent, only on logged days |

  Not available from Apple Health: screen time, mood.
- data_quality is 0.8 if any part was typed in by hand (`HKWasUserEntered=1` or source "Health"), else 1.0.
- An implausible value is kept but **excluded with a reason**. The limits:

  | Metric | Kept range |
  |---|---|
  | sleep | 60–960 min |
  | steps | ≤ 70,000 |
  | water | ≤ 8,000 ml |

- A (metric, date) that already has an observation is skipped (rule 5), so re-importing adds nothing.
- New ids continue after the highest existing number per prefix.

## Verified
- On a 90-day made-up export with a sleep drop planted on 25 Oct, it found "Sleep down 46 min from 2026-10-25".
- Name, DOB and sex never appear anywhere in the DB dump (tested).
- Real exports are git-ignored: `export.zip`, `export.xml`, `export_cda.xml`, `apple_health_export/`.
