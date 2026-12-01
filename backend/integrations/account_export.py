"""Account-owned health archive with offline links to supporting observations."""

import csv
from contextlib import closing
from html import escape
from io import TextIOWrapper
from tempfile import TemporaryFile
from urllib.parse import quote
from zipfile import ZIP_DEFLATED, ZipFile

from backend.data.db import loads
from backend.data.metrics import METRICS
from backend.data.queries import build_branch
from backend.data.store import health_connection
from backend.integrations.branches import _connect, _detail, _workspace_entries

PAGE = """<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>{title} | RootTrace</title><style>
body{{margin:2rem auto;padding:0 1.5rem;max-width:76rem;font:1rem/1.55 system-ui;color:#253531;background:#f8f5ed}}
a{{color:#225c51}} article{{margin:1.5rem 0;padding:1rem 1.5rem;border:1px solid #ddd7c8;border-radius:14px;background:#fff}}
table{{border-collapse:collapse;width:100%}} th,td{{padding:.5rem;border-bottom:1px solid #ddd7c8;text-align:left}}
tr:target,article:target{{background:#eee2a3}} .scroll{{overflow:auto}} small{{color:#475853}}
</style><body>"""


def _value(value):
    return escape(str(value)) if value is not None else "—"


def _anchor(record_id):
    return "#" + quote(str(record_id), safe="")


def _record_links(record_ids):
    return ", ".join(f'<a href="observations.html{_anchor(record_id)}">{_value(record_id)}</a>'
                     for record_id in record_ids)


def _table_start(headers):
    return '<div class="scroll"><table><thead><tr>' + "".join(f"<th>{_value(cell)}</th>" for cell in headers) + "</tr></thead><tbody>"


TABLE_END = "</tbody></table></div>"
OBSERVATION_COLUMNS = ("id", "date", "time", "metric", "value", "unit", "device", "source_id",
                       "source_file", "source_record_id", "data_quality", "normalization", "is_excluded", "exclusion_reason")
SOURCE_COLUMNS = ("id", "source_id", "source_file", "device", "raw_type", "raw_value", "raw_unit",
                  "recorded_at", "ended_at", "imported_at")


def _rows(conn, name, query):
    with conn.cursor(name=name) as cursor:
        cursor.execute(query)
        yield from cursor


def _spreadsheet_cell(value):
    # Keep user-controlled text inert when a spreadsheet opens the CSV.
    if isinstance(value, str) and value.lstrip().startswith(("=", "+", "-", "@")):
        return "'" + value
    return value


def _csv_row(writer, row, columns):
    writer.writerow(_spreadsheet_cell(row[column]) for column in columns)


def _observations(archive, conn):
    observation_query = "SELECT " + ", ".join(OBSERVATION_COLUMNS) + " FROM observations ORDER BY date, time, id"
    with (TextIOWrapper(archive.open("observations.csv", "w", force_zip64=True), encoding="utf-8", newline="") as csv_file):
        writer = csv.writer(csv_file)
        writer.writerow(OBSERVATION_COLUMNS)
        for row in _rows(conn, "export_observations_csv", observation_query):
            _csv_row(writer, row, OBSERVATION_COLUMNS)

    with TextIOWrapper(archive.open("observations.html", "w", force_zip64=True), encoding="utf-8") as page:
        page.write(PAGE.format(title="Observations") + '<main><a href="index.html">Back to account overview</a><h1>Observations</h1>')
        page.write(_table_start(("Record", "Date", "Metric", "Reading", "Source", "Status")))
        for row in _rows(conn, "export_observations_html", observation_query):
            metric = METRICS.get(row["metric"])
            reading = metric.display(row["value"]) if metric else f'{row["value"]} {row["unit"]}'
            status = f'Excluded · {row["exclusion_reason"]}' if row["is_excluded"] else "Included"
            cells = (row["id"], f'{row["date"]} {row["time"]}', metric.title if metric else row["metric"],
                     reading, row["source_file"], status)
            page.write(f'<tr id="{_value(row["id"])}">' + "".join(f"<td>{_value(cell)}</td>" for cell in cells) + "</tr>\n")
        page.write(TABLE_END + "</main></body></html>")

    with TextIOWrapper(archive.open("source-records.csv", "w", force_zip64=True), encoding="utf-8", newline="") as csv_file:
        writer = csv.writer(csv_file)
        writer.writerow(SOURCE_COLUMNS)
        source_query = "SELECT " + ", ".join(SOURCE_COLUMNS) + " FROM source_records ORDER BY recorded_at, id"
        for row in _rows(conn, "export_sources", source_query):
            _csv_row(writer, row, SOURCE_COLUMNS)


def _branch_html(branch, lifecycle=None, closed=None, resolution=None):
    lines = [f'<article id="branch-{_value(branch["id"])}"><h3>{_value(branch["title"])}</h3>',
             f'<p>{_value(branch.get("branch_type", "investigation"))} · {_value(lifecycle or branch["status"])}'
             f' · Started {_value(branch["start_date"])}' + (f' · Closed {_value(closed)}' if closed else '') + '</p>']
    if resolution:
        lines.append(f'<p><strong>Resolution</strong> {_value(resolution)}</p>')
    if change := branch.get("change_event"):
        lines.append(f'<p>{_value(change["label"])} · {_record_links(change["record_ids"])}</p>')
    if guidance := branch.get("guidance"):
        lines.append(f'<p>{_value(guidance["message"])}</p>')
    if summary := branch.get("draft_summary"):
        lines.append(f'<p><strong>Summary</strong> {_value(summary)}</p>')
    for hypothesis in branch.get("hypotheses", []):
        score = hypothesis.get("confidence")
        name = hypothesis.get("label") or hypothesis.get("text")
        lines.append(f'<h4>{_value(name)}' + (f' · {_value(score)}% pattern score' if score is not None else '') + '</h4>')
        if metric := METRICS.get(hypothesis.get("metric")):
            lines.append(f'<p><strong>Metric</strong> {_value(metric.title)} · {_value(metric.unit)}</p>')
        if comparison := hypothesis.get("comparison"):
            lines.append(f'<p><strong>Scoring comparison</strong> {_value(comparison["factor_condition"])} on '
                         f'{_value(comparison["k"])} of {_value(comparison["n"])} {_value(comparison["outcome_label"])} and '
                         f'{_value(comparison["j"])} of {_value(comparison["m"])} {_value(comparison["control_label"])}.</p>')
        for claim in hypothesis.get("claims", []):
            links = _record_links(claim["record_ids"])
            lines.append(f'<p>{_value(claim["text"])}' + (f' · {links}' if links else '') + '</p>')
        if hypothesis.get("test"):
            lines.append(f'<p><strong>Proposed test</strong> {_value(hypothesis["test"])}</p>')
    if experiment := branch.get("experiment"):
        lines.append(f'<p><strong>Experiment</strong> {_value(experiment["description"])} · {_value(experiment["status"])}</p>')
    reading_ids = [reading["id"] for reading in branch.get("evidence", [])]
    if reading_ids:
        lines.append(f'<p><strong>Linked readings</strong> {_record_links(reading_ids)}</p>')
    return "".join(lines) + "</article>"


def _workspace_history(user):
    entries = []
    with closing(_connect()) as conn:
        if conn.execute("SELECT to_regclass('workspace_experiment_tests')").fetchone()[0]:
            for row in conn.execute("""
                SELECT id, branch_id, factor, plan, start_date, finished_date, result
                FROM workspace_experiment_tests WHERE user_id = %s ORDER BY start_date, id
            """, (user.id,)):
                result = loads(row["result"], {})
                checks = conn.execute("""
                    SELECT date, exposed, outcome FROM workspace_experiment_check_ins
                    WHERE test_id = %s ORDER BY date
                """, (row["id"],))
                days = "; ".join(f'{_value(check["date"])} (factor {"yes" if check["exposed"] else "no"}, outcome '
                                 f'{"yes" if check["outcome"] else "no"})' for check in checks)
                entries.append(f'<article><h3>{_value(row["factor"])}</h3><a href="'
                               f'#branch-{quote(row["branch_id"], safe="")}">Investigation</a>'
                               f'<p>{_value(row["start_date"])} to {_value(row["finished_date"])} · {_value(row["plan"])}</p>'
                               f'<p>{_value(result.get("summary"))}</p><p>{days}</p></article>')
        if conn.execute("SELECT to_regclass('workspace_habits')").fetchone()[0]:
            for row in conn.execute("""
                SELECT h.branch_id, h.habit_name, h.status, h.target_value, h.target_unit,
                       c.date, c.status AS check_status, c.evidence_record_id
                FROM workspace_habits h
                LEFT JOIN workspace_habit_check_ins c ON c.branch_id = h.branch_id AND c.user_id = h.user_id
                WHERE h.user_id = %s ORDER BY h.branch_id, c.date
            """, (user.id,)):
                links = _record_links([row["evidence_record_id"]]) if row["evidence_record_id"] else ""
                entries.append(f'<p><a href="#branch-{quote(row["branch_id"], safe="")}">{_value(row["habit_name"])}</a>'
                               f' · {row["target_value"]:g} {_value(row["target_unit"])} · {_value(row["status"])}'
                               f' · {_value(row["date"])} · {_value(row["check_status"])} {links}</p>')
    return entries


def build_account_export(user):
    """Build on disk rather than gathering every imported health row in memory."""
    output = TemporaryFile(mode="w+b")
    try:
        with ZipFile(output, "w", ZIP_DEFLATED) as archive:
            with health_connection(user) as (conn, clock, _):
                summaries = conn.execute("""
                    SELECT metric, unit, COUNT(*) AS total, MIN(date) AS first, MAX(date) AS last
                    FROM observations GROUP BY metric, unit ORDER BY metric, unit
                """).fetchall()
                index = [PAGE.format(title="Account export"), '<main><h1>RootTrace account export</h1>',
                         '<p>Extract the ZIP and open this page to follow the links. '
                         'The CSV files can be opened in a spreadsheet.</p>',
                         '<nav><a href="observations.html">Browse linked observations</a> · '
                         '<a href="observations.csv">Observation CSV</a> · <a href="source-records.csv">Source record CSV</a></nav>',
                         '<h2>Metric coverage</h2>', _table_start(("Metric", "Unit", "Observations", "First date", "Last date"))]
                for row in summaries:
                    metric = METRICS.get(row["metric"])
                    cells = (metric.title if metric else row["metric"], row["unit"], row["total"], row["first"], row["last"])
                    index.append("<tr>" + "".join(f"<td>{_value(cell)}</td>" for cell in cells) + "</tr>")
                index.extend([TABLE_END, '<h2>Change events</h2>', '<ul>'])
                for row in conn.execute("SELECT date, label, record_ids FROM change_events ORDER BY date, id"):
                    index.append(f'<li>{_value(row["date"])} · {_value(row["label"])} · {_record_links(loads(row["record_ids"], []))}</li>')
                index.extend(['</ul>', '<h2>Branch history</h2>'])
                for row in conn.execute("SELECT id, end_date FROM branches ORDER BY start_date, id"):
                    if branch := build_branch(conn, row["id"], clock):
                        index.append(_branch_html(branch, closed=row["end_date"]))
                for row in conn.execute("SELECT date, statement, record_ids FROM knowledge ORDER BY date, id"):
                    index.append(f'<p>{_value(row["date"])} · {_value(row["statement"])} · {_record_links(loads(row["record_ids"], []))}</p>')
                index.append('<h2>Saved notes</h2>')
                for row in conn.execute("SELECT date, kind, text FROM notes ORDER BY date, time, id"):
                    index.append(f'<p>{_value(row["date"])} · {_value(row["kind"])} · {_value(row["text"])}</p>')
                _observations(archive, conn)
            for branch_id, payload in _workspace_entries(user.id):
                index.append(_branch_html(_detail(branch_id, payload, user), payload.get("lifecycle", "open"),
                                          payload.get("closed_date"), payload.get("resolution")))
            index.append('<h2>Tests and habit check-ins</h2>')
            index.extend(_workspace_history(user))
            archive.writestr("index.html", "\n".join(index) + "</main></body></html>")
        output.seek(0)
        return output
    except BaseException:
        output.close()
        raise
