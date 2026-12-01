from io import BytesIO
from zipfile import ZipFile

from fastapi.testclient import TestClient

from backend.auth.dependencies import CurrentUser
from backend.data.store import health_connection
from backend.integrations.app import app

ACCOUNT = {
    "full_name": "Export Owner",
    "email": "export-owner@example.test",
    "password": "TestPassword123",
}
TITLE = "Did sleep improve? <script>example</script>"
READING_ID = "sl_private_export"


def test_account_archive_links_history_and_never_shares_other_accounts_readings():
    with TestClient(app) as client:
        assert client.get("/api/export/account").status_code == 401
        user = CurrentUser(**client.post("/api/auth/register", json=ACCOUNT).raise_for_status().json()["user"])
        with health_connection(user) as (conn, _, _):
            conn.execute("""
                INSERT INTO source_records
                (id, source_id, source_file, device, raw_type, raw_value, raw_unit, recorded_at, imported_at)
                VALUES ('src-export', 'src-apple', 'export.xml', '=HYPERLINK("https://example.test")',
                        'sleep', '420', 'minutes', '2026-11-01T08:00:00+05:30', '2026-11-01')
            """)
            conn.execute("""
                INSERT INTO observations
                (id, source_record_id, metric, value, unit, date, time, device, source_id, source_file, data_quality, normalization)
                VALUES (%s, 'src-export', 'sleep_min', 420, 'minutes', '2026-11-01', '08:00:00',
                        '=HYPERLINK("https://example.test")', 'src-apple', 'export.xml', 1, 'canonical minutes')
            """, (READING_ID,))
        created = client.post("/api/branches", json={
            "title": TITLE, "branch_type": "habit", "start_date": "2026-11-01", "metrics": ["sleep_min"],
            "hypotheses": ["Track sleep"], "created_via": "manual", "generate_drafts": False,
        }).raise_for_status().json()["branch"]["id"]
        client.post(f"/api/branches/{created}/transition", json={"action": "dissolve"}).raise_for_status()

        assert client.get("/api/export/obsidian").status_code == 404
        response = client.get("/api/export/account").raise_for_status()
        assert response.headers["cache-control"] == "private, no-store"
        assert "roottrace-account.zip" in response.headers["content-disposition"]
        with ZipFile(BytesIO(response.content)) as archive:
            index = archive.read("index.html").decode()
            observations = archive.read("observations.html").decode()
            csv_contents = archive.read("observations.csv").decode()
            assert "&lt;script&gt;example&lt;/script&gt;" in index and "<script>" not in index
            assert "dissolved" in index and f'observations.html#{READING_ID}' in index
            assert f'id="{READING_ID}"' in observations
            assert "'=HYPERLINK" in csv_contents and "'=HYPERLINK" in archive.read("source-records.csv").decode()
            assert ACCOUNT["password"] not in index

        client.cookies.clear()
        client.post("/api/auth/register", json={**ACCOUNT, "email": "other-export@example.test"}).raise_for_status()
        response = client.get("/api/export/account").raise_for_status()
        with ZipFile(BytesIO(response.content)) as archive:
            assert all(READING_ID.encode() not in archive.read(path) for path in archive.namelist())
            assert b"Did sleep improve?" not in archive.read("index.html")
