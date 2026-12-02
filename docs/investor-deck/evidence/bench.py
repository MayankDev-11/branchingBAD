"""Synthetic benchmark: runs RootTrace's real Ask and branch-draft code against Bedrock on generated demo data
(never real health data), recording the usage block of every Converse response. No secrets are printed."""
import os, sys, json, time, tempfile
from uuid import uuid4
REPO = r"D:\Projects\BranchingBAD"
sys.path.insert(0, REPO); os.chdir(REPO)
from dotenv import load_dotenv
load_dotenv(os.path.join(REPO, ".env"))
label = sys.argv[1]; model_override = sys.argv[2] if len(sys.argv) > 2 else None
os.environ["ROOTTRACE_DATABASE_URL"] = os.environ["ROOTTRACE_TEST_DATABASE_URL"]      # isolated test DB, throwaway schemas
PREFIX = "bench_" + uuid4().hex[:8] + "_"
os.environ["ROOTTRACE_SCHEMA_PREFIX"] = PREFIX
os.environ["ROOTTRACE_TOKEN_KEY_FILE"] = os.path.join(tempfile.mkdtemp(), "token.key")
if model_override: os.environ["BEDROCK_MODEL_ID"] = model_override
LOG = []; CTX = {"tag": None}
from backend.ai import ask as ask_mod
from backend.ai.bedrock import new_bedrock_client as real_new
from backend.integrations import bedrock_drafts

class Rec:
    def __init__(self, real): self.real = real
    def converse(self, **kw):
        t = time.time(); err = None
        try:
            r = self.real.converse(**kw)
        except Exception as e:
            LOG.append(dict(tag=CTX["tag"], error=type(e).__name__, msg=str(e)[:160])); raise
        u = r.get("usage", {})
        LOG.append(dict(tag=CTX["tag"], model=kw["modelId"], region=self.real.meta.region_name,
            input=u.get("inputTokens"), output=u.get("outputTokens"), cache_read=u.get("cacheReadInputTokens", 0),
            cache_write=u.get("cacheWriteInputTokens", 0), stop=r.get("stopReason"),
            retries=r.get("ResponseMetadata", {}).get("RetryAttempts"), ms=round((time.time()-t)*1000),
            guardrail=bool(kw.get("guardrailConfig")), request_chars=len(json.dumps(kw, default=str))))
        return r
ask_mod._new_client = lambda: Rec(real_new(read_timeout=35))
bedrock_drafts.new_bedrock_client = lambda **k: Rec(real_new(**k))

ASKS = [("br_1", "Why do I get headaches?"), ("br_1", "Is low water linked to my headaches?"),
        ("br_1", "What changed in my sleep after 3 November?"), ("br_0", "Does late caffeine affect my sleep?"),
        (None, "Why has my sleep dropped recently?"), (None, "What patterns link screen time and sleep?"),
        ("br_1", "Which factor is most associated with my headaches?"), (None, "Why do I get headaches?")]
for b, q in ASKS:
    CTX["tag"] = "ask"
    try:
        a = ask_mod.ask(q, b)
        print("ask ok", b, "hyp=%d dropped=%d" % (len(a.hypotheses), a.dropped_claims), flush=True)
    except Exception as e:
        print("ask fail", b, type(e).__name__, str(e)[:120], flush=True)

from fastapi.testclient import TestClient
from backend.integrations.app import app
TITLES = ["Headaches around 4 pm", "Low energy in the afternoon", "Why is my sleep shorter lately?", "Poor sleep after late screen time"]
with TestClient(app) as c:
    c.post("/api/auth/demo").raise_for_status()
    for t in TITLES:
        CTX["tag"] = "draft"
        r = c.post("/api/branches", json={"title": t, "branch_type": "investigation", "outcome": "auto",
              "start_date": "2026-11-18", "metrics": [], "hypotheses": [], "created_via": "manual", "generate_drafts": True})
        print("draft", r.status_code, flush=True)
json.dump(LOG, open(os.path.join(os.path.dirname(os.path.abspath(__file__)), f"usage_{label}.json"), "w"), indent=1)
print("calls logged:", len(LOG))
from contextlib import closing
from psycopg2 import sql
from backend.data import db
with closing(db.connect()) as conn, conn:
    for (n,) in conn.execute("SELECT nspname FROM pg_namespace WHERE starts_with(nspname,%s)", (PREFIX,)).fetchall():
        conn.execute(sql.SQL("DROP SCHEMA {} CASCADE").format(sql.Identifier(n)))
print("cleaned schemas")
