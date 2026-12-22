"""Runtime configuration, loaded from environment variables.

Env files are the source of truth (same DATABASE_URL as the Prisma migrations).
Load `.env.local` yourself (e.g. `set -a; source ../../.env.local; set +a`) or
export the vars before launching `python -m ascent`.
"""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path
from urllib.parse import parse_qs, urlencode, urlparse, urlunparse


def _default_skills_dir() -> str:
    """Repo-relative default: packages/ascent/skills.

    config.py lives at packages/ascent/src/ascent/config.py, so the package
    root (packages/ascent) is two parents up.
    """
    here = Path(__file__).resolve()
    candidate = here.parents[2] / "skills"
    return str(candidate)


def _default_plugins_dir() -> str:
    """Repo-relative default: packages/agent-service/plugins (Hermes-style plugin folders)."""
    here = Path(__file__).resolve()
    return str(here.parents[2] / "plugins")


def _default_profiles_dir() -> str:
    """Repo-relative default: packages/agent-service/profiles (one dir per bot)."""
    here = Path(__file__).resolve()
    return str(here.parents[2] / "profiles")


def _csv(value: str | None) -> list[str]:
    if not value:
        return []
    return [item.strip() for item in value.split(",") if item.strip()]


def _paths(value: str | None) -> list[str]:
    """``os.pathsep``-separated directory list (``a:b`` on POSIX)."""
    if not value:
        return []
    return [item.strip() for item in value.split(os.pathsep) if item.strip()]


def plugins_settings_from_env(
    env: dict[str, str] | None = None,
) -> tuple[list[str], list[str] | None, list[str]]:
    """(roots, enabled-or-None, disabled) for the plugin loader.

    ``ASCENT_PLUGINS_DIR`` — one or more roots (``os.pathsep``-separated); default
    ``packages/agent-service/plugins``. ``ASCENT_PLUGINS_ENABLED`` — CSV allowlist
    of plugin keys; unset/empty means every discovered plugin loads.
    ``ASCENT_PLUGINS_DISABLED`` — CSV denylist (wins over enabled).
    """
    e = env if env is not None else dict(os.environ)
    roots = _paths(e.get("ASCENT_PLUGINS_DIR")) or [_default_plugins_dir()]
    enabled_csv = _csv(e.get("ASCENT_PLUGINS_ENABLED"))
    enabled = enabled_csv or None
    disabled = _csv(e.get("ASCENT_PLUGINS_DISABLED"))
    return roots, enabled, disabled


# Agent chat. This OpenAI project can call gpt-4o-mini, gpt-4.1, and gpt-5.4.
# Local, develop, and production set AGENT_LLM_MODEL to gpt-5.4. Planning,
# the campaign brief, and research use that model. Email drafts the agent
# stages are written on the web with EMAIL_DRAFT_MODEL, which defaults to
# gpt-4o-mini and does not follow AGENT_LLM_MODEL. The outreach cycle's
# composer has its own default, OUTREACH_LLM_MODEL, also gpt-4o-mini.
DEFAULT_OPENAI_MODEL = "gpt-4o-mini"


def _bool(value: str | None, default: bool = False) -> bool:
    if value is None:
        return default
    return value.strip().lower() in {"1", "true", "yes", "on"}


def pooled_database_url(raw: str) -> str:
    """Move the Supabase session pooler onto the transaction pooler.

    Session mode (port 5432) keeps one Postgres client per connection. A few
    warm processes then hit ``EMAXCONNSESSION`` at ``pool_size`` 15 — the error
    the creator chat surfaces when a turn cannot open a connection. Transaction
    mode (port 6543) holds a server connection only for a query. Direct and
    local URLs stay put so migrations keep a real session.

    Prisma's copy of this lives in ``packages/shared/src/prisma.ts``. This one
    only changes the port: ``pgbouncer`` / ``connection_limit`` are Prisma
    query params, and asyncpg would send them to Postgres and fail.
    """
    if not raw:
        return raw
    try:
        parsed = urlparse(raw)
    except ValueError:
        return raw
    host = parsed.hostname or ""
    if not host.endswith(".pooler.supabase.com"):
        return raw
    if parsed.port == 6543:
        return raw
    if parsed.port not in (None, 5432):
        return raw
    netloc = parsed.netloc
    if netloc.endswith(":5432"):
        netloc = f"{netloc[:-5]}:6543"
    elif ":" not in netloc.rsplit("@", 1)[-1]:
        netloc = f"{netloc}:6543"
    else:
        return raw
    return urlunparse(parsed._replace(netloc=netloc))


def resolve_sslrootcert(raw: str) -> str:
    """Point sslrootcert at the CA file copied into the image.

    The web app resolves ``sslrootcert=certs/supabase-ca.crt`` from the repo
    root. The agent image keeps that file at ``/app/certs``. A relative path
    that is missing makes asyncpg raise FileNotFoundError before it listens.
    """
    if not raw or "sslrootcert=" not in raw:
        return raw
    try:
        parsed = urlparse(raw)
    except ValueError:
        return raw
    query = parse_qs(parsed.query, keep_blank_values=True)
    cert = (query.get("sslrootcert") or [""])[0]
    if not cert:
        return raw
    candidates = [Path(cert)]
    if not Path(cert).is_absolute():
        candidates.append(Path("/app") / cert)
        here = Path(__file__).resolve()
        candidates.extend(parent / cert for parent in here.parents)
    found = next((str(path.resolve()) for path in candidates if path.is_file()), None)
    if not found:
        return raw
    query["sslrootcert"] = [found]
    return urlunparse(parsed._replace(query=urlencode(query, doseq=True)))


def asyncpg_connect_kwargs(database_url: str) -> dict[str, int]:
    """Transaction-mode Supavisor rejects named prepared statements."""
    host = ""
    try:
        host = urlparse(database_url).hostname or ""
    except ValueError:
        return {}
    if host.endswith(".pooler.supabase.com"):
        return {"statement_cache_size": 0}
    return {}


def _database_url(e: dict[str, str]) -> str:
    """The dev database, or the creator-test clone when the flag is on.

    The same switch the web app reads (``packages/shared/src/prisma.ts``). Both
    processes have to move together: the agent writes sourcing candidates
    through its own pool, so an agent left on dev while the screen reads the
    clone would have them disagree about who is on the campaign.
    """
    if not _bool(e.get("CREATOR_TEST_DB")):
        return resolve_sslrootcert(pooled_database_url(e["DATABASE_URL"]))
    url = (e.get("CREATOR_TEST_DATABASE_URL") or "").strip()
    if not url:
        raise RuntimeError(
            "CREATOR_TEST_DB is set but CREATOR_TEST_DATABASE_URL is empty. "
            "Run `node scripts/creator-test-db.mjs` to build the clone."
        )
    return resolve_sslrootcert(pooled_database_url(url))


@dataclass
class Config:
    # Only DATABASE_URL is required. Slack tokens are optional: the gateway runs
    # HTTP-only unless both are set.
    slack_bot_token: str = ""
    slack_app_token: str = ""
    database_url: str = ""
    # HTTP surface (behind api-gateway). Always on.
    http_host: str = "0.0.0.0"
    http_port: int = 8790
    allowed_users: list[str] = field(default_factory=list)
    allow_all_users: bool = False
    require_mention_in_channels: bool = True
    history_limit: int = 20
    # `interrupt` | `queue` — how a message that arrives mid-turn is handled.
    busy_mode: str = "queue"

    # -- Agent loop (this plan) --
    # Where the skill docs live (skills_list / skill_view tools).
    skills_dir: str = field(default_factory=_default_skills_dir)
    # One directory per bot: profile.yaml + SOUL.md. See ascent.profiles.
    profiles_dir: str = field(default_factory=_default_profiles_dir)
    # Max LLM<->tool iterations inside one User Turn (upstream: agent.max_iterations).
    # A profile may raise its own ceiling in profile.yaml (`max_iterations:`).
    max_iterations: int = 8
    # LLM provider selection, mirroring agent-service (createReasoner):
    #   AGENT_LLM_PROVIDER=openai|anthropic (inferred from which key is set)
    #   AGENT_LLM_MODEL, OPENAI_API_KEY / ANTHROPIC_API_KEY, AGENT_LLM_TIMEOUT_MS
    llm_provider: str | None = None
    llm_model: str | None = None
    openai_api_key: str | None = None
    anthropic_api_key: str | None = None
    openai_base_url: str | None = None
    llm_timeout_s: float = 180.0
    llm_temperature: float = 0.4
    # Optional path to a Hermes-compatible MCP config (JSON or YAML) with
    # top-level ``mcp_servers``. Empty/unset → MCP discovery is skipped.
    mcp_config_path: str | None = None
    # Hermes-style plugin folders (plugin.yaml + __init__.py::register(ctx)).
    # See plugins_settings_from_env for the env vars.
    plugins_dirs: list[str] = field(default_factory=lambda: [_default_plugins_dir()])
    plugins_enabled: list[str] | None = None
    plugins_disabled: list[str] = field(default_factory=list)
    # Own-creator search. On for now: the list is beauty-tagged accounts that
    # already have an email. Either can be turned off without a code change.
    sourcing_include_beauty: bool = True
    sourcing_require_email: bool = True
    # Tool names removed from the campaign-chat allowlist for this deployment
    # (ASCENT_CREATOR_CAMPAIGN_TOOLS_DISABLED, CSV; the legacy
    # ASCENT_CM_TOOLS_DISABLED is still honoured). Use it when a plugin
    # supersedes a builtin flow so the model has one path.
    creator_campaign_tools_disabled: list[str] = field(default_factory=list)
    # ``DEBUG`` prints each LLM iteration + tool call/result. Default INFO.
    log_level: str = "INFO"

    @classmethod
    def from_env(cls, env: dict[str, str] | None = None) -> "Config":
        e = env if env is not None else dict(os.environ)
        if not e.get("DATABASE_URL"):
            raise RuntimeError("Missing required env var: DATABASE_URL.")
        mcp_path = (e.get("ASCENT_MCP_CONFIG") or "").strip() or None
        plugin_roots, plugins_enabled, plugins_disabled = plugins_settings_from_env(e)
        return cls(
            slack_bot_token=e.get("SLACK_BOT_TOKEN", ""),
            slack_app_token=e.get("SLACK_APP_TOKEN", ""),
            database_url=_database_url(e),
            http_host=e.get("ASCENT_HTTP_HOST", "0.0.0.0"),
            http_port=int(e.get("ASCENT_HTTP_PORT", "8790")),
            allowed_users=_csv(e.get("SLACK_ALLOWED_USERS")),
            allow_all_users=_bool(e.get("SLACK_ALLOW_ALL_USERS")),
            require_mention_in_channels=_bool(e.get("SLACK_THREAD_REQUIRE_MENTION"), default=True),
            history_limit=int(e.get("ASCENT_HISTORY_LIMIT", "20")),
            busy_mode=e.get("ASCENT_BUSY_MODE", "queue").strip().lower(),
            skills_dir=e.get("ASCENT_SKILLS_DIR", _default_skills_dir()),
            profiles_dir=e.get("ASCENT_PROFILES_DIR", _default_profiles_dir()),
            max_iterations=int(e.get("ASCENT_MAX_ITERATIONS", "8")),
            llm_provider=e.get("AGENT_LLM_PROVIDER"),
            llm_model=e.get("AGENT_LLM_MODEL"),
            openai_api_key=e.get("OPENAI_API_KEY"),
            anthropic_api_key=e.get("ANTHROPIC_API_KEY"),
            openai_base_url=e.get("OPENAI_BASE_URL") or None,
            llm_timeout_s=float(e.get("AGENT_LLM_TIMEOUT_MS", "180000")) / 1000.0,
            llm_temperature=float(e.get("AGENT_LLM_TEMPERATURE", "0.4")),
            mcp_config_path=mcp_path,
            plugins_dirs=plugin_roots,
            plugins_enabled=plugins_enabled,
            plugins_disabled=plugins_disabled,
            sourcing_include_beauty=_bool(e.get("SOURCING_INCLUDE_BEAUTY"), default=True),
            sourcing_require_email=_bool(e.get("SOURCING_REQUIRE_EMAIL"), default=True),
            creator_campaign_tools_disabled=_csv(
                e.get("ASCENT_CREATOR_CAMPAIGN_TOOLS_DISABLED")
                or e.get("ASCENT_CM_TOOLS_DISABLED")
            ),
            log_level=(e.get("ASCENT_LOG_LEVEL") or "INFO").strip().upper() or "INFO",
        )

    @property
    def slack_enabled(self) -> bool:
        return bool(self.slack_bot_token and self.slack_app_token)

    def user_allowed(self, user_id: str | None) -> bool:
        if self.allow_all_users:
            return True
        if not user_id:
            return False
        return user_id in self.allowed_users
