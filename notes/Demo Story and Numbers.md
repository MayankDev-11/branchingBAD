---
tags: [roottrace, demo, data]
updated: 2026-12-01
---
# Demo story and numbers (`generate_demo.py`, seed 42)

Back to [[00 Home]]

- Range 2026-08-25 → 2026-11-22. Clock starts **2026-11-20**. Advancing clamps to 11-22. The UI buttons are now **Run to experiment result** and **Reset replay**.
- `BASE_SLEEP = 427` min (7 h 07 m). `CAFFEINE_COST = 29` min (the lesson reads "about 30").
- Wake time is 07:00. `lights_out` is stored as minutes after noon.
- Early headaches: 09-03, 09-19, 10-02. Caffeine slip on 10-15.
- Sleep is dated by the **wake-up day**, so headache on day D vs sleep on day D uses lag 0.

## November table (3–12 Nov, hand-set)

| Date | Sleep min | Water ml | Headache | Late screen (min, evening before) |
|---|---|---|---|---|
| 11-03 | 352 | 1950 | 1 | 82 |
| 11-04 | 345 | 850 | 1 | 91 |
| 11-05 | 404 | 2050 | 0 | 77 |
| 11-06 | 399 | 900 | 0 | 85 |
| 11-07 | 355 | 1900 | 1 | 88 |
| 11-08 | 358 | 2000 | 0 | 79 |
| 11-09 | 445 | 780 | 1 | 74 (the counterexample: headache after a good night) |
| 11-10 | 403 | 2100 | 0 | 32 |
| 11-11 | 349 | 920 | 1 | 90 |
| 11-12 | 403 | 1980 | 0 | 81 |

Experiment nights are 11-13 to 11-22. Lights-out was missed on 11-15 (371) and 11-21 (368).

## Branches
- **br_0** (lane 2): "Caffeine after 4 PM & sleep?"
  - Hypotheses hy_01–hy_03: late caffeine, dinner timing, late workout.
  - **exp_0** starts 10-08 and runs 14 days. Criterion `mean_above` sleep > 420. Adherence `caffeine_pm == 0`.
  - Locked 10-07, concluded 10-22 → **kn_1** "Caffeine after 4 PM cuts my sleep by about 30 min" (high).
- **br_1** (lane 1): "Why do I keep getting headaches?"
  - Started on the sleep event's detected_on date (11-07); linked to ce_1.
  - Hypotheses hy_11 Short sleep (night < 6 h, lag 0), hy_12 Low water (< 1 L), hy_13 Screen light before bed (> 1 h after 10 PM, lag 1).
  - **exp_1** "Lights out by 11:30 PM" starts 11-13 and runs 10 days. Criterion `count_days` sleep > 420 on ≥ 7. Adherence `lights_out <= 690`. Locked 11-12.

## Numbers the demo shows
- ce_1 "Sleep down 47 min", 11-03, detected 11-07. Only one trunk change event.
- br_1 confidence:

  | Hypothesis | Confidence | Why |
  |---|---|---|
  | Short sleep | 60% | 4/5 − 1/5 |
  | Low water | 40% | |
  | Screen | 20% | |

  The old sample JSON had 72/41/28; the new numbers come from the data (rule 9).
- At clock 11-20: exp_1 has run 8 days with 7 adherent (88%), status active.
- After the replay (clock 11-22): exp_1 is **supported**, br_1 concluded with end_date 11-22, and kn_2 reads "Lights out by 11:30 PM kept my sleep over 7 hours on 8 of 10 nights, and headache days fell from 5 to 0". The UI shows "10 of 10 nights · 80% adherence · SUPPORTED".
- Topbar in the UI: 704 observations at the 20 Nov clock (720 after the replay). Counts come from Python.
