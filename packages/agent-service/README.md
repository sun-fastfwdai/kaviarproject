# Ascent agent

Ascent agent — the **Campaign Manager chat** runtime and the only live agent.
It runs the Campaign Manager **agent loop in-process** (LLM ↔ tools) for each turn,
routes each chat to a durable Postgres session, and enforces one in-flight turn per
session (queue + `/stop`). Turns arrive over **HTTP** (behind the api-gateway, which
authenticates the user) and, optionally, **Slack** (Socket Mode).

The old LangGraph specialists + CLI (`archive/agent-service`) are archived under
[`archive/agent-service`](../../archive/agent-service) — see its `ARCHIVED.md`.

```
Browser (web CM panel)                 Slack (Socket Mode, optional)
   │  JWT                                  │
   ▼                                       │
api-gateway ── /cm/* ──► ascent agent ◄─────────┘
                           │
                           ├── session/queue ──► Postgres (gateway_sessions / _messages / _memory)
                           └── agent loop (in-process): LLM ↔ tools (bounded, interruptible)
```

Two layers are sourced from the local [`hermes-agent`](../../../hermes-agent):
- **Gateway seams** (session keys, message-event normalization, busy guard,
  `/stop` / `/new`) — trimmed from `gateway/*`.
- **Agent loop** (`AIAgent`, `conversation_loop`, `tool_executor`, tool
  schema/dispatch `model_tools`/`toolsets`, `system_prompt`/`prompt_builder`, the
  `clarify`/`memory`/`session_search`/`todo`/`skills` tools, and a lean MCP
  client from `tools/mcp_tool.py`) — **ported** (not vendored verbatim): the
  upstream modules' transitive closure is ~560k LOC / ~90 deps, so
  `src/ascent/agent/*` and `src/ascent/tools/*` re-implement their contracts
  as a small, dependency-light slice. SQLite/FTS5 is replaced by Postgres;
  schema ownership stays in Prisma (`packages/shared/prisma/schema.prisma`).

## What it does (v1)

| Concern | Behavior |
|---------|----------|
| Platform | HTTP (behind api-gateway `/cm/*`) + optional Slack (Socket Mode) |
| Auth | HTTP: gateway JWT (identity via `x-user-id`). Slack: `SLACK_ALLOWED_USERS` allowlist (or `SLACK_ALLOW_ALL_USERS=true` for dev) |
| Slash | Slack only: `/stop` `/new` `/campaign <id>` `/status` `/help` (typed inline, bypass busy guard) |
| Busy | One turn per session; extra messages queue (FIFO). `ASCENT_BUSY_MODE=interrupt` to stop-and-replace instead |
| Agent | In-process loop: LLM (OpenAI/Anthropic) ↔ tools, bounded by `ASCENT_MAX_ITERATIONS`, interruptible via `/stop` |
| Tools | Locked allowlist: `clarify`, `memory`, `session_search`, `todo`, `skills_list`, `skill_view`, `bind_campaign` — plus any tools from loaded **plugins**. Creator brief/search is owned by plugins (e.g. `creator-campaign`). CM does not own `mcp__*` or `delegate_*` tools. |
| Plugins | Hermes-style folders (`plugin.yaml` + `__init__.py::register(ctx)`) under `ASCENT_PLUGINS_DIR` (default [`plugins/`](plugins)). A plugin written for `~/.hermes/plugins` drops in unchanged. |
| MCP | Loaded at startup via `ASCENT_MCP_CONFIG`; reserved for the Discovery Specialist nest. Requires `pip install 'ascent[mcp]'` plus `uv` for `uvx influencers-club-mcp`. |
| Streaming | Best-effort thinking reaction only (Slack); no edit-in-place |
| Out of scope | web/vision tools, terminal/code/browser/cron/kanban, Telegram/Discord, campaign data/delegation tools (archived), Hermes MCP OAuth/sampling/elicitation |

## Skills (progressive disclosure)

Skills are folders under [`skills/`](skills) (`ASCENT_SKILLS_DIR`), each with a
`SKILL.md` plus optional bundled files
(`scripts/`, `references/`, `guidelines.md`, …) — the Claude/Hermes skill model's
three levels:

1. **Metadata** — every turn the system prompt advertises available skills
   (name + one-line summary) under *# Available skills* (the `campaign-manager`
   skill is loaded in full as the CM persona, so it isn't re-listed).
2. **Instructions** — `skill_view(name=...)` returns that skill's `SKILL.md` and
   its `files` list.
3. **Bundled files** — `skill_view(name=..., file=...)` reads a bundled resource
   or script **as text** (sandboxed to the skill dir; scripts are *not* executed
   — terminal is off the allowlist).

Add a skill with **zero code**: drop `packages/agent-service/skills/<name>/SKILL.md`.
Its one-line summary is the YAML frontmatter `description` (Hermes/agentskills
style: `---\nname: …\ndescription: …\n---`) or, for legacy skills without
frontmatter, the first `# heading`. It's auto-discovered by `skills_list`,
advertised in the prompt, and readable via `skill_view` on the next turn. A
`SKILL.md` copied from `~/.hermes/skills/<name>/` works as is.

## Plugins (Hermes-compatible)

Plugins add **tools** the same way `~/.hermes/plugins/<slug>/` does in
hermes-agent — the loader (`src/ascent/plugins/`) implements the same contract,
so a plugin folder can be copied between the two without edits:

```
plugins/creator-campaign/
├── plugin.yaml         name / version / description / provides_tools (informational)
├── __init__.py         def register(ctx): ctx.register_tool(name, toolset, schema, handler, emoji=…)
├── brief.py search.py  plugin code — sibling modules loaded by path
└── tests/test_brief.py the plugin's own tests (collected by `pytest` here too)
```

- **Handler contract** is Hermes': `handler(args: dict, **kwargs) -> str`,
  called with `task_id`, `session_id`, `user_task` (plus `session_key`,
  `campaign_id`, `ctx` for Ascent-aware plugins — filtered to what the
  signature accepts). Sync handlers run in a worker thread; `async def` works too;
  dict results are JSON-encoded. `check_fn`, `requires_env`, `override` behave
  as upstream. `register_skill` / `register_hook` are accepted (hooks are no-ops).
- **Where tools go**: the shared `registry`, under the `toolset` the plugin
  registered them with — that set is the unit a profile takes (see *Profiles*).
  MCP-prefixed names are never exposed to a chat.
- **State dir**: plugins that call `hermes_constants.get_hermes_home()` get
  `HERMES_HOME` → `ASCENT_HOME` → `~/.ascent` (shim in `src/hermes_constants.py`).

Env:

| Var | Default | Meaning |
|-----|---------|---------|
| `ASCENT_PLUGINS_DIR` | `packages/agent-service/plugins` | One or more roots, `os.pathsep`-separated (e.g. `plugins:~/.hermes/plugins`; first root wins on duplicate keys) |
| `ASCENT_PLUGINS_ENABLED` | *(all discovered)* | CSV allowlist of plugin keys (`creator-campaign`, `category/slug`) |
| `ASCENT_PLUGINS_DISABLED` | *(none)* | CSV denylist; wins over enabled |
| `ASCENT_HOME` | `~/.ascent` | Plugin state dir when `HERMES_HOME` is unset |

Inspect without booting the gateway:

```bash
python -m ascent.plugins list    # discovered plugins, loaded?, tools, skipped tools
python -m ascent.plugins tools   # OpenAI-format schemas of every plugin tool
```

The bundled `creator-campaign` plugin (+ `skills/creator-campaign/SKILL.md`) is
the brief intake: the CM proposes campaign facts + every creator criterion as
chat text and the user edits by chatting; nothing is stored until they approve.
Then `campaign_brief_create` writes the brief once — complete and final — under
`<home>/campaigns/<campaign_id>.json` (Postgres `campaign_briefs` inside
Ascent), refusing with `brief_incomplete` if any fact or criterion is missing.
`campaign_brief_update` edits it afterwards. The `creator-sourcing` plugin maps
the brief's criteria to influencers.club discovery filters
(`generate_creator_filter`) and runs the search → swipe → lookalike loop. Its
profile keywords, content keywords and hashtags are not ANDed into one filter —
they are expanded into *combinations* (one keyword per axis) that are searched
side by side, so the swipe batch says which direction fits. Liked seeds then
drive `generate_lookalikes`, which adds 20 creators to the final candidate
table per call; the campaign target is measured on what the user selects there,
not on emails found.

## Profiles (which bot a turn is)

One process serves every chat. A profile is one directory under
[`profiles/`](profiles) — `profile.yaml` + `SOUL.md` — and adding a bot is
adding a directory; no code names any of them.

What the bot may call is a **toolset**, the same unit a plugin registers under:

```yaml
toolsets:          # taken whole — a tool the plugin gains reaches this bot
  - market_research
exclude:           # …except these members
  - market_research_run
tools:             # named one by one: plumbing, and tools borrowed from
  - clarify        # another bot's set
  - memory
  - todo
plugins: none      # `all` lets every loaded plugin's tools join as well
skills: none       # `all` advertises the skill library in the prompt
```

Naming the set instead of its members is what keeps a profile from going stale:
copying a plugin's 25 tool names into YAML means editing YAML every time the
plugin changes. `exclude` is how a bot says "all of it except that one" — the
research chat builds its brief step by step, so it drops the one-call pipeline
that Kay and the HTTP form keep.

A toolset that resolves to nothing fails at boot (`python -m ascent`), because a
bot that silently cannot do its job is the failure this loader exists to prevent.

## MCP (optional)

Hermes-style MCP client, ported as a lean slice (`tools/mcp_tool.py`). It connects
to external MCP servers, discovers their tools, and registers them into the same
registry the agent loop uses (`mcp__<server>__<tool>`).

```bash
pip install -e ".[dev,mcp]"   # mcp SDK + PyYAML
```

Set `ASCENT_MCP_CONFIG` to a JSON or YAML file (Hermes-compatible shape). The
repo default wires **Influencers Club** for creator discovery and vetting:

```json
{
  "mcp_servers": {
    "influencers-club": {
      "command": "uvx",
      "args": ["influencers-club-mcp"],
      "env": {
        "INFLUENCERS_CLUB_API_KEY": "${INFLUENCERS_CLUB_API_KEY}"
      }
    }
  }
}
```

Requires `INFLUENCERS_CLUB_API_KEY` and `uv` (`pip install uv`). See
[`examples/mcp_servers.json`](examples/mcp_servers.json) and the
[Influencers Club MCP guide](https://docs.influencers.club/guides/mcp-server).
Per-server options:
`timeout`, `connect_timeout`, `transport: sse`, `tools.include` / `tools.exclude`
(globs), `utilities: false` to skip resources/prompts wrappers, `enabled: false`.

Not ported from upstream Hermes MCP: OAuth PKCE, sampling, elicitation, OSV
malware preflight, stdio watchdog, image/audio MEDIA cache.

## Prerequisites

1. **Postgres migrated** with the gateway tables:
   ```bash
   pnpm db:migrate:deploy   # gateway_sessions/_messages + gateway_memory (20260727160000)
   ```
2. **An LLM key for the loop** — `OPENAI_API_KEY` or `ANTHROPIC_API_KEY` (the loop
   runs in the ascent process; provider is inferred from whichever is set).

There is no separate agent-service to run anymore. Business tools that talked to
it were removed (see *What it does*).

## Create the Slack app (Socket Mode + OAuth)

One Slack app covers tenant **Connect** (OAuth install from Settings/Home) and
Campaign Manager chat (Socket Mode). Manifest: `docs/slack-app-manifest.yaml`.

1. https://api.slack.com/apps → **Create New App** → *From an app manifest* →
   paste `docs/slack-app-manifest.yaml`.
2. **Basic Information → App-Level Tokens** → Generate Token with
   `connections:write` → `SLACK_APP_TOKEN` (`xapp-...`).
3. **Install App** → copy **Bot User OAuth Token** (`xoxb-...`) → `SLACK_BOT_TOKEN`.
4. **Basic Information** → copy **Client ID**, **Client Secret**, **Signing Secret**
   → `SLACK_CLIENT_ID` / `SLACK_CLIENT_SECRET` / `SLACK_SIGNING_SECRET`.
5. For local-only chat, set `SLACK_ALLOW_ALL_USERS=true`. Otherwise find your
   Slack user id (profile → *Copy member ID*, `U...`) and put it in
   `SLACK_ALLOWED_USERS`.

DMs always respond. In channels the bot only replies when @mentioned
(`SLACK_THREAD_REQUIRE_MENTION=true`, default). The Messages tab is enabled so
you can DM the bot without inviting it to a channel first.

## Configure env

Set in the repo `.env.local` (see `.env.local.example` → *Ascent agent*):

```bash
DATABASE_URL=postgresql://postgres:postgres@localhost:5432/postgres
OPENAI_API_KEY=sk-...            # or ANTHROPIC_API_KEY
ASCENT_HTTP_PORT=8790           # HTTP surface behind the api-gateway (/cm/*)
# Slack is optional — leave blank to run HTTP-only:
SLACK_BOT_TOKEN=xoxb-...
SLACK_APP_TOKEN=xapp-...
SLACK_ALLOWED_USERS=U0123ABC
```

## Run

Foreground (recommended while developing — logs go to the terminal):

```bash
# Postgres + the rest of the app (once)
pnpm dev:host

# Hermes agent, DEBUG logs
bash scripts/dev-ascent.sh
bash scripts/dev-ascent.sh INFO          # no system-prompt / tool-result dumps
bash scripts/dev-ascent.sh DEBUG --reload
```

Or from the package:

```bash
cd packages/ascent
python -m venv .venv && source .venv/bin/activate
pip install -e ".[dev]"

# export env (or `set -a; source ../../.env.local; set +a`)
ASCENT_LOG_LEVEL=DEBUG python -m ascent
```

The agent always serves HTTP on `ASCENT_HTTP_PORT` (default 8790); Slack Socket Mode
starts too when both Slack tokens are set.

### Watching a turn

`ASCENT_LOG_LEVEL=DEBUG` (the launcher default) prints the loop as it happens:

```
INFO  ascent.runner                turn session=http:… campaign=… user=who are you
INFO  ascent.agent.conversation    turn start user=who are you history=2 max_iter=8
DEBUG ascent.agent.conversation    system prompt (… chars): …
INFO  ascent.agent.conversation    llm[1/8] tools=['skill_view'] text=
INFO  ascent.agent.tools           tool → skill_view({"name": "campaign-manager"})
DEBUG ascent.agent.tools           tool ← skill_view …
INFO  ascent.agent.conversation    llm[2/8] tools=- text=I'm the Campaign Manager…
INFO  ascent.agent.conversation    turn ended: reason=final_text steps=2 … reply=…
```

Chat from the CM panel at http://localhost:3000, or hit the agent directly (skips the gateway):

```bash
curl -s localhost:8790/v1/cm/chat -H 'x-user-id: u-demo' \
  -H 'content-type: application/json' \
  -d '{"message":"who are you","campaignId":"<campaign-uuid>"}'
```

Persona / skills live in [`skills/`](skills) — edit `campaign-manager/SKILL.md` and send another message (no restart). Loop / tool code is under `src/ascent/agent/` and `src/ascent/tools/`; use `--reload` or restart after those changes.

Offline loop tests (no API key / DB):

```bash
cd packages/ascent && .venv/bin/python -m pytest tests/test_agent_loop.py -q
```

Persisted transcript:

```bash
docker compose exec postgres psql -U postgres -d postgres -c \
  "select role, left(content,80), created_at from gateway_messages order by created_at desc limit 20;"
```

## Smoke checklist (local)

1. Start Postgres and `python -m ascent`; logs show `Ascent HTTP listening on …`
   (and `Slack Socket Mode enabled` if tokens are set).
2. `curl localhost:8790/healthz` → `{"ok": true}`.
3. Chat over HTTP as the gateway would (identity via header):
   ```bash
   curl -s localhost:8790/v1/cm/chat -H 'x-user-id: u-demo' \
     -H 'content-type: application/json' \
     -d '{"message":"hello","campaignId":"<campaign-uuid>"}'
   ```
   → `{"reply":"…"}`.
4. Send two requests quickly for the same user+campaign → the second is queued and
   answered after the first. `POST /v1/cm/stop {campaignId}` interrupts a turn.
5. (Slack) DM `/help`, `/campaign <uuid>`, `/stop`, `/new` behave as before.

## Tests

Pure-Python unit tests (no DB/Slack/LLM needed):

```bash
cd packages/ascent
pip install -e ".[dev]"
pytest                       # session keys, concurrency, slash, agent loop, mcp, plugins
pytest plugins/creator-campaign   # a plugin's own tests, Hermes-style (HERMES_HOME=$(mktemp -d) to isolate)
# or, without pytest installed:
python tests/test_agent_loop.py   # scripted-LLM loop: tools, clarify, interrupt, step limit, cache
python tests/test_mcp_tool.py     # MCP naming, schema, fake register/dispatch (no live server)
```

`tests/test_agent_loop.py` drives the real loop with a `ScriptedLLM` + in-memory
fakes (no Postgres/network): tool loop, `clarify` ends the turn, `/stop` interrupt
mid-turn, step-budget exhaustion, per-session agent cache + invalidation.

## Layout

```
src/ascent/
  __main__.py          python -m ascent (builds AgentManager + HTTP adapter + optional Slack)
  config.py            env: HTTP port, Slack (optional), DATABASE_URL, LLM, skills dir, plugins
  skill_meta.py        SKILL.md frontmatter → one-line summary (Hermes/agentskills compatible)
  plugins/             Hermes-compatible plugin loader (plugin.yaml + register(ctx) → registry)
    manifest.py        discover plugin dirs (flat or category/slug), parse plugin.yaml
    loader.py          PluginContext.register_tool + sync/kwargs → async/ctx handler adapter
    compat.py          HERMES_HOME / ASCENT_HOME resolution for `hermes_constants` shim
    __main__.py        python -m ascent.plugins list|tools
src/hermes_constants.py  shim so Hermes plugins import unchanged
  runner.py            thin loop: auth → slash → busy → agent turn → reply → drain queue
  session_keys.py      build_session_key / SessionSource (slack + http)
  session_store.py     Postgres session + transcript + gateway_memory (asyncpg)
  slash.py             /stop /new /campaign /status /help
  concurrency.py       one-in-flight per session_key + queue + /stop flag
  agent/               the ported Hermes User-Turn core
    ai_agent.py        AIAgent + AgentManager (per-session cache, run_turn, interrupt)
    conversation.py    run_conversation — bounded LLM↔tool loop (← conversation_loop.py)
    tool_executor.py   dispatch tool calls → role="tool" results (← tool_executor.py)
    system_prompt.py   CM identity from SKILL.md (← system_prompt/prompt_builder.py)
    session_env.py     turn-scoped ASCENT_SESSION_*  (+ HERMES_* alias)
    llm.py             OpenAI / Anthropic / ScriptedLLM behind one complete() seam
  tools/               the locked toolset (← model_tools/toolsets + tools/*)
    registry.py        register / get_definitions / dispatch + CM_TOOLSET allowlist
    clarify_tool.py memory_tool.py session_search_tool.py todo_tool.py skills_tool.py
    bind_campaign.py     bind_campaign (local session store)
    mcp_tool.py        optional MCP client (stdio/HTTP/SSE) → registry (← tools/mcp_tool.py)
  platforms/
    base.py            MessageEvent + BasePlatformAdapter
    http.py            HttpAdapter (aiohttp: /v1/cm/chat, /v1/cm/stop, /healthz)
    slack.py           SlackAdapter (Socket Mode)
skills/                CM persona + progressive-disclosure skill docs (moved from agent-service)
plugins/               Hermes-style plugins (creator-campaign: brief intake gate + search plan)
```

## Attribution

Gateway seams and the agent-loop core are adapted from the local `hermes-agent`
project (`gateway/*`, `run_agent.py`, `agent/conversation_loop.py`,
`agent/tool_executor.py`, `agent/system_prompt.py`, `agent/prompt_builder.py`,
`model_tools.py`, `toolsets.py`, the `clarify`/`memory`/`session_search`/
`todo`/`skills` tools, and a lean slice of `tools/mcp_tool.py`). Because the
upstream modules are not separable (their transitive closure is ~560k LOC / ~90
deps), they are **ported** — re-implemented to the same contracts as a small
slice — not copied verbatim. Storage, product naming (**Ascent**), the tool
allowlist, and the agent target (Ascent Campaign Manager) are Ascent-specific.
