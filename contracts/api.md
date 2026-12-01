# RootTrace API Contract

Base URL (local): `http://localhost:8000`
Frontend dev origin (add to FastAPI CORSMiddleware): `http://localhost:5173`

## Endpoints
- `GET /api/graph` -> matches `contracts/sample_graph.json`
- `GET /api/branches/{id}` -> matches `contracts/sample_branch.json` for demo branches. A workspace branch that returns local guidance has a `guidance` object with `title` and `message`, and empty `hypotheses` and `evidence` arrays. See `contracts/sample_workspace_guidance.json`.
- `POST /api/branches` -> clearly unrelated investigation questions without manual metrics or hypotheses return 422 with a helpful message. Unsupported health topics can return local guidance.
- With Bedrock configured, `generate_drafts: true` on a new investigation and `POST /api/branches/{id}/drafts` can return zero to three Claude-ranked hypotheses. When Claude finds no suitable factors, the branch returns `guidance` and an empty list. Each hypothesis has `metric`, `metric_label`, and `paired_days`. Scored hypotheses include `confidence` and a `comparison` with `k`, `n`, `j`, `m`, group labels, the factor and outcome conditions, and `lag_days`. An optional `ai_priority` gives the tracking priority as a percentage in increments of 25 and the number of factor days used. A ranked hypothesis can include an evidence-checked `ranking_reason`. Branch details can include `draft_summary`.
- If there is no score from linked health readings, a factor can gain a pattern score from a matching locked test's check-ins. It requires the test's minimum number of check-ins and its minimum group size for both factor answers and both outcome answers. These comparisons have `comparison.source: "check_ins"` and the usual `k`, `n`, `j`, `m` counts. Check-ins remain available through the test endpoints.
- Workspace investigations with a measured outcome include `outcome_metric`. Hypotheses can include their `metric` key. Evidence Links use shared record IDs from scored observation comparisons of the same factor and outcome. A branch's evidence list shows recent cited readings. Factor-only readings are available separately from scores.
- Unscored Bedrock hypotheses can include a factor-only reading summary in `claims` with local record links. Each factor is evaluated independently. A factor with no linked readings has an empty `claims` array.
- `GET /api/branches/{id}/drafts` returns `can_generate`, `provider`, `sent_to_ai`, and `related_resolutions`. The Bedrock audit has one JSON request per line. Both Bedrock requests use scrubbed text. The evidence packet contains daily aggregate comparisons drawn from the signed-in account's linked data.
- `POST /api/branches/{id}/transition` accepts `{"action":"resolve"}` with an optional `resolution` note. RootTrace records the latest completed test when available and records the status if neither a note nor a test exists. A later Bedrock draft can use up to three recent resolutions for the same account and outcome.
- `GET /api/branches/{id}/tests/protocol` -> read-only preview of the eligible hypotheses, check-in questions, and comparison rules. See `contracts/sample_workspace_test_protocol.json`.
- `GET /api/branches/{id}/tests` -> returns the signed-in user's tests as an array. `POST` sends `{"rank": 1, "expected_factor": "Short sleep"}` to lock the chosen plan. `expected_factor` optionally guards against a stale preview.
- `POST /api/branches/{id}/tests/{test_id}/check-ins` -> stores `{"date": "YYYY-MM-DD", "exposed": true, "outcome": false}` locally. Identical retries are safe. A different entry for a saved date returns 409.
- `POST /api/branches/{id}/tests/{test_id}/finish` evaluates the saved check-ins. `POST /api/branches/{id}/tests/{test_id}/cancel` closes the test with its observations preserved. Test mutations return `contracts/sample_workspace_test.json` shape. These routes apply to workspace investigations.
- `GET /api/records/{id}` -> matches `contracts/sample_record.json`
- `POST /api/experiments/{id}/lock` -> locks `success_criterion`, sets `locked=true`, `locked_at`
- `POST /api/demo/advance` -> body `{"days": number}`, returns updated `GET /api/graph` shape
- `POST /api/ask` -> body `{"branch_id": string | null, "question": string}`, returns `contracts/sample_ask.json` shape
- `GET /api/report/weekly` -> returns `{ "lines": [{ "text": string, "record_ids": string[] }], "audio_url": string }`
- `GET /api/insights` -> matches `contracts/sample_insights.json` (lists shortened in the sample). Every number on the Insights, Profile and Data & help pages: the sleep shift and its normal range, the last 28 days with record ids, weekly late screen time, all hypotheses with k/n/j/m, the running experiment night by night, and record counts per metric, source and week.
- `GET /api/export/account` -> authenticated `application/zip` download. Extract the archive and open `index.html` for metric coverage, branch history, tests and check-ins. Evidence links open individual rows in `observations.html`. `observations.csv` contains normalized readings, and `source-records.csv` contains their imported source records.
- `POST /api/import/apple-health?filename=export.zip` -> body is the raw file (export.zip or export.xml, up to 2 GB, not multipart). Runs the Apple Health importer into its own database (`backend/data/apple_health.db`), never the demo one. Returns the import summary: `source_file`, `records_read`, `records_used`, `records_skipped`, `profile_skipped`, `raw_inserted`, `observations` (`{metric: days}`), `excluded`, `already_present`, `first_date`, `last_date`. 400 for other file types or unreadable exports.

All `/api/*` data routes need the signed-in session cookie (`roottrace_session`) from `/api/auth/*`.
