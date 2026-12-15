"""Entry point: ``python -m ascent``.

Boots the Postgres session store, the agent profiles, the in-process agent loop,
and an HTTP surface (behind the api-gateway). Slack Socket Mode is started too
when ``SLACK_BOT_TOKEN`` + ``SLACK_APP_TOKEN`` are set. Requires DATABASE_URL and
an LLM key (see config.py); HTTP listens on ``ASCENT_HTTP_PORT`` (default 8790).

One process serves every profile: the same config, the same credentials, the
same tool registry. A profile is a prompt and an allowlist, not a deployment.
"""

from __future__ import annotations

import asyncio
import logging

from .agent.ai_agent import AgentManager
from .agent.llm import make_llm
from .config import Config
from .platforms.http import HttpAdapter
from .platforms.slack import SlackAdapter
from .plugins import load_plugins, plugin_tool_names, unload_plugins
from .profiles import ProfileError, load_profiles
from .runner import AscentRunner
from .session_store import SessionStore
from .tools import registry as tool_registry
from .tools.mcp_tool import discover_mcp_tools, shutdown_mcp_servers


async def run() -> None:
    # Level is applied after Config.from_env so ASCENT_LOG_LEVEL is honored.
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s %(name)s %(message)s",
        force=True,
    )
    log = logging.getLogger("ascent")

    config = Config.from_env()
    level = getattr(logging, config.log_level, logging.INFO)
    logging.getLogger().setLevel(level)
    logging.getLogger("ascent").setLevel(level)
    # Keep SDK HTTP internals quiet so DEBUG is the agent loop, not wire dumps.
    for noisy in ("httpx", "httpx2", "httpcore", "openai", "anthropic", "aiohttp.access"):
        logging.getLogger(noisy).setLevel(logging.WARNING)
    log.info("log level: %s", config.log_level)

    store = SessionStore(config.database_url)
    await store.connect()

    # Optional MCP servers (stdio / HTTP / SSE) — no-op if unset or sdk missing.
    mcp_names = await discover_mcp_tools(config.mcp_config_path)
    if mcp_names:
        log.info("MCP tools ready (%d): %s", len(mcp_names), ", ".join(mcp_names))

    # Hermes-style plugins (plugin.yaml + register(ctx)); their tools join the CM allowlist.
    plugins = load_plugins(
        config.plugins_dirs, enabled=config.plugins_enabled, disabled=config.plugins_disabled
    )
    if plugins:
        log.info(
            "plugins ready (%d): %s",
            len(plugins),
            ", ".join(f"{p.key}[{len(p.tools)}]" for p in plugins),
        )
    else:
        log.info("no plugins loaded (dirs: %s)", ", ".join(config.plugins_dirs))

    # One registry for the process: the routes and the turns must agree on what
    # a profile is. Loaded after plugins so a profile can allowlist their tools.
    profiles = load_profiles(config.profiles_dir)

    # A toolset that resolves to nothing is the silent failure the profile
    # loader exists to prevent: the bot boots and is simply unable to do its
    # job. Everything that registers tools has run by now, so check it here.
    empty = [
        f"{p.name}:{name}" for p in profiles.all() for name in p.toolsets
        if not tool_registry.names_in_toolset(name)
    ]
    if empty:
        raise ProfileError(f"toolsets with no registered tools: {', '.join(empty)}")

    log.info(
        "profiles ready (%d): %s",
        len(profiles.all()),
        ", ".join(f"{p.name}[{len(p.enabled_tools(plugin_tool_names()))}]" for p in profiles.all()),
    )

    # Fail fast if no LLM is configured (the loop runs in-process).
    llm = make_llm(config)
    log.info("LLM provider: %s", llm.provider_info)
    manager = AgentManager(config=config, store=store, llm=llm, profiles=profiles)

    # Kickoff resume: when the panel re-opens a campaign it already greeted,
    # replay the last assistant message instead of running a new LLM turn.
    async def last_assistant_reply(source) -> str | None:
        session = await store.get_or_create(source)
        history = await store.load_history(session.session_id, config.history_limit)
        for message in reversed(history):
            if message.role == "assistant":
                return message.content
        return None

    # HTTP surface (always on; sits behind the api-gateway).
    http_adapter = HttpAdapter(
        host=config.http_host,
        port=config.http_port,
        resume_provider=last_assistant_reply,
        profiles=profiles,
    )
    http_runner = AscentRunner(
        config=config, adapter=http_adapter, store=store, manager=manager, require_allowlist=False
    )
    http_adapter.set_stop_handler(http_runner.request_stop)

    adapters = [http_adapter]
    tasks = [asyncio.create_task(http_adapter.connect())]

    # Slack Socket Mode (optional).
    slack_adapter: SlackAdapter | None = None
    if config.slack_enabled:
        slack_adapter = SlackAdapter(
            bot_token=config.slack_bot_token,
            app_token=config.slack_app_token,
            require_mention_in_channels=config.require_mention_in_channels,
        )
        AscentRunner(config=config, adapter=slack_adapter, store=store, manager=manager)
        adapters.append(slack_adapter)
        tasks.append(asyncio.create_task(slack_adapter.connect()))
        log.info("Slack Socket Mode enabled")
    else:
        log.info("Slack disabled (set SLACK_BOT_TOKEN + SLACK_APP_TOKEN to enable)")

    log.info("Ascent agent starting (http port=%d)", config.http_port)
    try:
        await asyncio.gather(*tasks)
    finally:
        for adapter in adapters:
            await adapter.disconnect()
        await shutdown_mcp_servers()
        unload_plugins()
        await store.close()


def main() -> None:
    try:
        asyncio.run(run())
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
