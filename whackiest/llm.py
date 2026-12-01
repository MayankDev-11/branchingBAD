"""Zero-dependency multi-provider LLM client with secret scrubbing and .env support.

Supports:
- Gemini (`GEMINI_API_KEY`)
- OpenAI (`OPENAI_API_KEY`)
- GitHub Models (`GITHUB_MODELS_TOKEN` or `GITHUB_TOKEN` in Actions when enabled)
- Anthropic (`ANTHROPIC_API_KEY`)

All HTTP calls use Python's stdlib `urllib.request` so the toolkit runs in any
repository or GitHub Actions runner with zero pip installs. Every outbound text
payload is scrubbed for common API keys, tokens, private keys, and credentials
before leaving the machine.
"""

from __future__ import annotations

import json
import os
import re
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

# Patterns scrubbed before any diff or snippet is sent to an external LLM.
_SECRET_PATTERNS: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----"), "[REDACTED_PRIVATE_KEY]"),
    (re.compile(r"\b(sk-[A-Za-z0-9_-]{16,})\b"), "[REDACTED_API_KEY]"),
    (re.compile(r"\b(AIza[0-9A-Za-z_-]{25,})\b"), "[REDACTED_GOOGLE_KEY]"),
    (re.compile(r"\b(gh[pousr]_[A-Za-z0-9]{20,})\b"), "[REDACTED_GH_TOKEN]"),
    (re.compile(r"\b(github_pat_[A-Za-z0-9_]{20,})\b"), "[REDACTED_GH_TOKEN]"),
    (re.compile(r"\b(AKIA[0-9A-Z]{16})\b"), "[REDACTED_AWS_KEY]"),
    (re.compile(r"\b(xox[baprs]-[A-Za-z0-9-]{10,})\b"), "[REDACTED_TOKEN]"),
    (re.compile(r"(?i)(bearer\s+)[A-Za-z0-9._~+/-]{16,}=*"), r"\1[REDACTED_TOKEN]"),
    (re.compile(r"(?i)(postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis)://[^\s'\"`]+"), r"\1://[REDACTED_DB_URL]"),
    (
        re.compile(
            r"(?i)\b([A-Z0-9_]*(?:API_KEY|SECRET|TOKEN|PASSWORD|PASSWD|PRIVATE_KEY|ACCESS_KEY)[A-Z0-9_]*\s*[:=]\s*['\"]?)([^'\"\s#]{6,})(['\"]?)"
        ),
        r"\1[REDACTED]\3",
    ),
)

DEFAULT_GEMINI_MODELS: tuple[str, ...] = (
    "gemini-3.5-flash-lite",
    "gemini-2.5-flash",
    "gemini-2.0-flash",
)
DEFAULT_OPENAI_MODEL = "gpt-4o-mini"
DEFAULT_GITHUB_MODEL = "openai/gpt-4o-mini"
DEFAULT_ANTHROPIC_MODEL = "claude-3-5-haiku-latest"


def scrub_secrets(text: str) -> str:
    """Remove likely credentials, tokens, DB URLs, and private keys from text."""
    cleaned = text
    for pattern, replacement in _SECRET_PATTERNS:
        cleaned = pattern.sub(replacement, cleaned)
    return cleaned


def load_dotenv_file(repo_root: Path) -> dict[str, str]:
    """Read key=value pairs from `<repo_root>/.env` without printing or mutating os.environ."""
    env_path = repo_root / ".env"
    values: dict[str, str] = {}
    if not env_path.is_file():
        return values
    try:
        raw = env_path.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return values
    for line in raw.splitlines():
        stripped = line.strip()
        if not stripped or stripped.startswith("#") or "=" not in stripped:
            continue
        key, val = stripped.split("=", 1)
        key = key.strip()
        if key.startswith("export "):
            key = key[7:].strip()
        val = val.strip()
        if len(val) >= 2 and val[0] == val[-1] and val[0] in ("'", '"'):
            val = val[1:-1]
        if key:
            values[key] = val
    return values


def get_env_setting(name: str, repo_root: Path | None = None, default: str = "") -> str:
    """Resolve a setting from process env first, falling back to `<repo_root>/.env`."""
    direct = os.environ.get(name, "").strip()
    if direct:
        return direct
    if repo_root is not None:
        dotenv_val = load_dotenv_file(repo_root).get(name, "").strip()
        if dotenv_val:
            return dotenv_val
    return default


def resolve_provider(preferred: str = "auto", repo_root: Path | None = None) -> tuple[str, str]:
    """Return `(provider_name, api_key)` or `("offline", "")` if no key/offline forced."""
    if get_env_setting("WHACKIEST_OFFLINE", repo_root).lower() in ("1", "true", "yes"):
        return ("offline", "")
    pref = (preferred or get_env_setting("WHACKIEST_LLM_PROVIDER", repo_root) or "auto").lower().strip()
    if pref == "offline":
        return ("offline", "")

    candidates: list[tuple[str, str]] = [
        ("gemini", get_env_setting("GEMINI_API_KEY", repo_root)),
        ("openai", get_env_setting("OPENAI_API_KEY", repo_root)),
        ("anthropic", get_env_setting("ANTHROPIC_API_KEY", repo_root)),
        (
            "github-models",
            get_env_setting("GITHUB_MODELS_TOKEN", repo_root)
            or (
                get_env_setting("GITHUB_TOKEN", repo_root)
                if get_env_setting("WHACKIEST_ENABLE_GITHUB_MODELS", repo_root).lower() in ("1", "true", "yes")
                else ""
            ),
        ),
    ]
    if pref != "auto":
        for name, key in candidates:
            if name == pref:
                return (name, key) if key else ("offline", "")
        if pref == "github-models":
            gh_tok = get_env_setting("GITHUB_TOKEN", repo_root)
            return ("github-models", gh_tok) if gh_tok else ("offline", "")
        return ("offline", "")

    for name, key in candidates:
        if key:
            return (name, key)
    return ("offline", "")


def _http_post_json(url: str, payload: dict[str, Any], headers: dict[str, str], timeout: float) -> dict[str, Any]:
    body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(url, data=body, headers=headers, method="POST")
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        raw = resp.read().decode("utf-8", errors="replace")
    return json.loads(raw)


def _extract_json_block(text: str) -> dict[str, Any] | None:
    stripped = text.strip()
    if stripped.startswith("```"):
        stripped = re.sub(r"^```(?:json)?\s*", "", stripped)
        stripped = re.sub(r"\s*```$", "", stripped)
    try:
        parsed = json.loads(stripped)
        if isinstance(parsed, dict):
            return parsed
    except json.JSONDecodeError:
        pass
    start = stripped.find("{")
    end = stripped.rfind("}")
    if start != -1 and end > start:
        try:
            parsed = json.loads(stripped[start : end + 1])
            if isinstance(parsed, dict):
                return parsed
        except json.JSONDecodeError:
            return None
    return None


def call_llm_text(
    *,
    system_prompt: str,
    user_prompt: str,
    repo_root: Path | None = None,
    provider: str = "auto",
    expect_json: bool = False,
    timeout: float = 10.0,
    max_tokens: int = 1200,
) -> tuple[str | None, str]:
    """Call configured LLM with scrubbed prompts. Returns `(text_or_none, provider_used)`.

    Never raises on network/auth/rate-limit errors; returns `(None, "offline")` so callers
    fall back cleanly to deterministic analysis.
    """
    resolved, api_key = resolve_provider(provider, repo_root)
    if resolved == "offline" or not api_key:
        return (None, "offline")

    safe_system = scrub_secrets(system_prompt)
    safe_user = scrub_secrets(user_prompt)

    try:
        if resolved == "gemini":
            text = _call_gemini(safe_system, safe_user, api_key, repo_root, expect_json, timeout, max_tokens)
            return (text, "gemini") if text else (None, "offline")
        if resolved in ("openai", "github-models"):
            text = _call_openai_compat(
                safe_system, safe_user, api_key, resolved, repo_root, expect_json, timeout, max_tokens
            )
            return (text, resolved) if text else (None, "offline")
        if resolved == "anthropic":
            text = _call_anthropic(safe_system, safe_user, api_key, repo_root, timeout, max_tokens)
            return (text, "anthropic") if text else (None, "offline")
    except (urllib.error.URLError, urllib.error.HTTPError, TimeoutError, OSError, json.JSONDecodeError, KeyError, ValueError):
        return (None, "offline")
    return (None, "offline")


def call_llm_json(
    *,
    system_prompt: str,
    user_prompt: str,
    repo_root: Path | None = None,
    provider: str = "auto",
    timeout: float = 10.0,
    max_tokens: int = 900,
) -> tuple[dict[str, Any] | None, str]:
    """Call configured LLM and parse a JSON object response safely."""
    text, used = call_llm_text(
        system_prompt=system_prompt,
        user_prompt=user_prompt,
        repo_root=repo_root,
        provider=provider,
        expect_json=True,
        timeout=timeout,
        max_tokens=max_tokens,
    )
    if not text:
        return (None, "offline")
    parsed = _extract_json_block(text)
    if parsed is None:
        return (None, "offline")
    return (parsed, used)


def _call_gemini(
    system_prompt: str,
    user_prompt: str,
    api_key: str,
    repo_root: Path | None,
    expect_json: bool,
    timeout: float,
    max_tokens: int,
) -> str | None:
    custom_model = get_env_setting("WHACKIEST_GEMINI_MODEL", repo_root)
    models = (custom_model,) if custom_model else DEFAULT_GEMINI_MODELS
    gen_config: dict[str, Any] = {"temperature": 0.1, "maxOutputTokens": max_tokens}
    if expect_json:
        gen_config["responseMimeType"] = "application/json"
    payload = {
        "systemInstruction": {"parts": [{"text": system_prompt}]},
        "contents": [{"role": "user", "parts": [{"text": user_prompt}]}],
        "generationConfig": gen_config,
    }
    headers = {"Content-Type": "application/json", "x-goog-api-key": api_key}

    for model in models:
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
        try:
            data = _http_post_json(url, payload, headers, timeout)
            candidates = data.get("candidates") or []
            if not candidates:
                continue
            parts = candidates[0].get("content", {}).get("parts", [])
            out = "".join(p.get("text", "") for p in parts if "text" in p and not p.get("thought")).strip()
            if out:
                return out
        except (urllib.error.HTTPError, urllib.error.URLError, TimeoutError, OSError, ValueError):
            continue
    return None


def _call_openai_compat(
    system_prompt: str,
    user_prompt: str,
    api_key: str,
    provider: str,
    repo_root: Path | None,
    expect_json: bool,
    timeout: float,
    max_tokens: int,
) -> str | None:
    if provider == "github-models":
        url = get_env_setting("WHACKIEST_GITHUB_MODELS_URL", repo_root) or "https://models.github.ai/inference/chat/completions"
        model = get_env_setting("WHACKIEST_GITHUB_MODEL", repo_root) or DEFAULT_GITHUB_MODEL
    else:
        url = get_env_setting("WHACKIEST_OPENAI_URL", repo_root) or "https://api.openai.com/v1/chat/completions"
        model = get_env_setting("WHACKIEST_OPENAI_MODEL", repo_root) or DEFAULT_OPENAI_MODEL

    payload: dict[str, Any] = {
        "model": model,
        "temperature": 0.1,
        "max_tokens": max_tokens,
        "messages": [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_prompt},
        ],
    }
    if expect_json:
        payload["response_format"] = {"type": "json_object"}
    headers = {"Content-Type": "application/json", "Authorization": f"Bearer {api_key}"}
    data = _http_post_json(url, payload, headers, timeout)
    choices = data.get("choices") or []
    if not choices:
        return None
    return str(choices[0].get("message", {}).get("content", "")).strip() or None


def _call_anthropic(
    system_prompt: str,
    user_prompt: str,
    api_key: str,
    repo_root: Path | None,
    timeout: float,
    max_tokens: int,
) -> str | None:
    model = get_env_setting("WHACKIEST_ANTHROPIC_MODEL", repo_root) or DEFAULT_ANTHROPIC_MODEL
    payload = {
        "model": model,
        "max_tokens": max_tokens,
        "temperature": 0.1,
        "system": system_prompt,
        "messages": [{"role": "user", "content": user_prompt}],
    }
    headers = {
        "Content-Type": "application/json",
        "x-api-key": api_key,
        "anthropic-version": "2023-06-01",
    }
    data = _http_post_json("https://api.anthropic.com/v1/messages", payload, headers, timeout)
    blocks = data.get("content") or []
    out = "".join(b.get("text", "") for b in blocks if b.get("type") == "text").strip()
    return out or None
