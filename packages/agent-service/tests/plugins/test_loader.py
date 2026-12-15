"""Plugin loader: manifest discovery, enable/disable, Hermes handler adaptation."""

from __future__ import annotations

import json
import os
import sys
import textwrap
from pathlib import Path

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "..", "src"))
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from fakes import FakeStore  # noqa: E402

from ascent.plugins import PluginLoader, discover_plugins, install_hermes_compat  # noqa: E402
from ascent.plugins.manifest import parse_manifest_text  # noqa: E402
from ascent.tools.registry import ToolContext, ToolRegistry  # noqa: E402


def _ctx(**kwargs) -> ToolContext:
    base = dict(
        session_key="ascent:cm:http:user:t",
        session_id="sess-plugin-1",
        campaign_id="camp-1",
        store=FakeStore(),
        skills_dir="skills",
    )
    base.update(kwargs)
    return ToolContext(**base)


def _write_plugin(root: Path, key: str, init_src: str, manifest: str | None = None) -> Path:
    plugin_dir = root / key
    plugin_dir.mkdir(parents=True)
    (plugin_dir / "plugin.yaml").write_text(
        manifest
        if manifest is not None
        else textwrap.dedent(
            f"""\
            name: {key.split('/')[-1]}
            version: 1.2.3
            description: "test plugin"
            provides_tools:
              - t_{key.split('/')[-1].replace('-', '_')}
            """
        ),
        encoding="utf-8",
    )
    (plugin_dir / "__init__.py").write_text(textwrap.dedent(init_src), encoding="utf-8")
    return plugin_dir


_ECHO_PLUGIN = """\
    import json

    def handle_echo(args, **kwargs):
        return json.dumps({"echo": args, "session_id": kwargs.get("session_id"), "task_id": kwargs.get("task_id")})

    def register(ctx):
        ctx.register_tool(
            name="echo_tool",
            toolset="echo",
            schema={"name": "echo_tool", "description": "echo", "parameters": {"type": "object", "properties": {}}},
            handler=handle_echo,
            emoji="x",
        )
"""


# ---------------------------------------------------------------------------
# Manifest
# ---------------------------------------------------------------------------


def test_parse_manifest_text_fallback_matches_yaml_shape(monkeypatch):
    text = textwrap.dedent(
        """\
        name: creator-campaign
        version: 0.1.0
        description: "Campaign brief intake gate"
        author: sunchoi
        provides_tools:
          - campaign_brief_update
          - creator_search
        """
    )
    expected = parse_manifest_text(text)
    # Force the no-PyYAML branch and compare.
    import builtins

    real_import = builtins.__import__

    def _no_yaml(name, *a, **k):
        if name == "yaml":
            raise ImportError("no yaml")
        return real_import(name, *a, **k)

    monkeypatch.setattr(builtins, "__import__", _no_yaml)
    fallback = parse_manifest_text(text)
    assert fallback == expected
    assert fallback["provides_tools"] == ["campaign_brief_update", "creator_search"]


def test_discover_flat_and_category_layouts(tmp_path: Path):
    _write_plugin(tmp_path, "alpha", _ECHO_PLUGIN)
    _write_plugin(tmp_path, "marketing/beta", _ECHO_PLUGIN)
    (tmp_path / "not-a-plugin").mkdir()
    (tmp_path / "no-init").mkdir()
    (tmp_path / "no-init" / "plugin.yaml").write_text("name: no-init\n", encoding="utf-8")

    manifests = discover_plugins([tmp_path])
    assert [m.key for m in manifests] == ["alpha", "marketing/beta"]
    assert manifests[0].version == "1.2.3"
    assert manifests[1].module_name == "hermes_plugins.marketing__beta"
    assert manifests[1].provides_tools == ["t_beta"]


def test_first_root_wins_for_duplicate_keys(tmp_path: Path):
    a = tmp_path / "a"
    b = tmp_path / "b"
    _write_plugin(a, "dup", _ECHO_PLUGIN)
    _write_plugin(b, "dup", _ECHO_PLUGIN)
    manifests = discover_plugins([a, b])
    assert len(manifests) == 1
    assert manifests[0].path == a / "dup"


# ---------------------------------------------------------------------------
# Loading + enable/disable
# ---------------------------------------------------------------------------


def test_load_registers_tools_and_is_idempotent(tmp_path: Path):
    _write_plugin(tmp_path, "alpha", _ECHO_PLUGIN)
    reg = ToolRegistry()
    loader = PluginLoader(registry=reg)

    loaded = loader.load([tmp_path])
    assert [p.key for p in loaded] == ["alpha"]
    assert loaded[0].tools == ["echo_tool"]
    assert reg.has("echo_tool")
    assert reg.get_toolset("echo_tool") == "echo"

    again = loader.load([tmp_path])
    assert [p.key for p in again] == ["alpha"]
    assert loader.tool_names() == ["echo_tool"]

    loader.unload_all()
    assert not reg.has("echo_tool")
    assert loader.tool_names() == []


def test_enabled_allowlist_and_disabled_denylist(tmp_path: Path):
    _write_plugin(tmp_path, "alpha", _ECHO_PLUGIN)
    _write_plugin(tmp_path, "beta", _ECHO_PLUGIN.replace("echo_tool", "beta_tool"))

    only_beta = PluginLoader(registry=ToolRegistry()).load([tmp_path], enabled=["beta"])
    assert [p.key for p in only_beta] == ["beta"]

    without_alpha = PluginLoader(registry=ToolRegistry()).load([tmp_path], disabled=["alpha"])
    assert [p.key for p in without_alpha] == ["beta"]

    denied_wins = PluginLoader(registry=ToolRegistry()).load([tmp_path], enabled=["alpha"], disabled=["alpha"])
    assert denied_wins == []


def test_broken_plugin_does_not_break_others(tmp_path: Path):
    _write_plugin(tmp_path, "bad-import", "raise RuntimeError('boom at import')\n")
    _write_plugin(
        tmp_path,
        "bad-register",
        """\
        def register(ctx):
            ctx.register_tool("half", "half", {"name": "half", "parameters": {"type": "object", "properties": {}}}, lambda a, **k: "x")
            raise RuntimeError("boom in register")
        """,
    )
    _write_plugin(tmp_path, "no-register", "VALUE = 1\n")
    _write_plugin(tmp_path, "ok", _ECHO_PLUGIN)

    reg = ToolRegistry()
    loaded = PluginLoader(registry=reg).load([tmp_path])
    assert [p.key for p in loaded] == ["ok"]
    assert reg.has("echo_tool")
    assert not reg.has("half")  # rolled back with the failed register()


def test_collision_with_existing_tool_is_skipped_unless_override(tmp_path: Path):
    reg = ToolRegistry()

    async def builtin(args, ctx):
        return "builtin"

    reg.register(name="echo_tool", toolset="builtin", schema={"name": "echo_tool", "parameters": {}}, handler=builtin)
    _write_plugin(tmp_path, "alpha", _ECHO_PLUGIN)
    loaded = PluginLoader(registry=reg).load([tmp_path])
    assert loaded[0].tools == []
    assert loaded[0].skipped_tools[0][0] == "echo_tool"
    assert reg.get_toolset("echo_tool") == "builtin"

    _write_plugin(tmp_path / "o", "alpha", _ECHO_PLUGIN.replace('emoji="x",', 'emoji="x", override=True,'))
    loaded2 = PluginLoader(registry=reg).load([tmp_path / "o"])
    assert loaded2[0].tools == ["echo_tool"]
    assert reg.get_toolset("echo_tool") == "echo"


def test_requires_env_and_check_fn_gate_registration(tmp_path: Path, monkeypatch):
    monkeypatch.delenv("PLUGIN_TEST_KEY", raising=False)
    _write_plugin(
        tmp_path,
        "gated",
        """\
        def register(ctx):
            schema = {"name": "x", "parameters": {"type": "object", "properties": {}}}
            ctx.register_tool("needs_env", "g", dict(schema, name="needs_env"), lambda a, **k: "1", requires_env=["PLUGIN_TEST_KEY"])
            ctx.register_tool("check_false", "g", dict(schema, name="check_false"), lambda a, **k: "1", check_fn=lambda: False)
            ctx.register_tool("check_true", "g", dict(schema, name="check_true"), lambda a, **k: "1", check_fn=lambda: True)
        """,
    )
    reg = ToolRegistry()
    loaded = PluginLoader(registry=reg).load([tmp_path])
    assert loaded[0].tools == ["check_true"]
    assert {name for name, _ in loaded[0].skipped_tools} == {"needs_env", "check_false"}


# ---------------------------------------------------------------------------
# Handler adaptation (Hermes sync/kwargs → Ascent async/ctx)
# ---------------------------------------------------------------------------


async def test_sync_handler_receives_hermes_kwargs(tmp_path: Path):
    _write_plugin(tmp_path, "alpha", _ECHO_PLUGIN)
    reg = ToolRegistry()
    PluginLoader(registry=reg).load([tmp_path])

    out = json.loads(await reg.dispatch("echo_tool", {"a": 1}, _ctx()))
    assert out == {"echo": {"a": 1}, "session_id": "sess-plugin-1", "task_id": "sess-plugin-1"}


async def test_handler_without_var_kwargs_gets_only_declared_params(tmp_path: Path):
    _write_plugin(
        tmp_path,
        "strict",
        """\
        def handle(args, session_id=None):
            return {"sid": session_id, "n": len(args)}

        def register(ctx):
            ctx.register_tool("strict_tool", "s", {"name": "strict_tool", "parameters": {"type": "object", "properties": {}}}, handle)
        """,
    )
    reg = ToolRegistry()
    PluginLoader(registry=reg).load([tmp_path])
    out = json.loads(await reg.dispatch("strict_tool", {"a": 1, "b": 2}, _ctx()))
    assert out == {"sid": "sess-plugin-1", "n": 2}  # dict result coerced to JSON


async def test_async_handler_and_ctx_aware_handler(tmp_path: Path):
    _write_plugin(
        tmp_path,
        "asyncp",
        """\
        async def handle(args, ctx=None, **kwargs):
            return f"campaign={ctx.campaign_id}"

        def register(ctx):
            ctx.register_tool("async_tool", "a", {"name": "async_tool", "parameters": {"type": "object", "properties": {}}}, handle)
        """,
    )
    reg = ToolRegistry()
    PluginLoader(registry=reg).load([tmp_path])
    assert await reg.dispatch("async_tool", {}, _ctx()) == "campaign=camp-1"


async def test_handler_exception_surfaces_as_tool_error(tmp_path: Path):
    _write_plugin(
        tmp_path,
        "boom",
        """\
        def handle(args, **kwargs):
            raise ValueError("nope")

        def register(ctx):
            ctx.register_tool("boom_tool", "b", {"name": "boom_tool", "parameters": {"type": "object", "properties": {}}}, handle)
        """,
    )
    reg = ToolRegistry()
    PluginLoader(registry=reg).load([tmp_path])
    out = json.loads(await reg.dispatch("boom_tool", {}, _ctx()))
    assert "boom_tool failed: nope" in out["error"]


def test_register_skill_and_hook_are_accepted(tmp_path: Path):
    _write_plugin(
        tmp_path,
        "skilled",
        """\
        def register(ctx):
            ctx.register_skill("guide", "skills/guide")
            ctx.register_hook("pre_tool_call", lambda *a, **k: None)
        """,
    )
    loader = PluginLoader(registry=ToolRegistry())
    loaded = loader.load([tmp_path])
    assert loaded[0].skills == {"skilled:guide": tmp_path / "skilled" / "skills" / "guide"}
    assert loader.skills() == loaded[0].skills


# ---------------------------------------------------------------------------
# Turn handlers — the one extension point beyond tools
# ---------------------------------------------------------------------------

_TURN_PLUGIN = """\
    async def handle_turn(ctx, message, *, profile, session):
        return {"handled": True, "reply": message}

    def register(ctx):
        ctx.register_turn_handler("demo_intake", handle_turn)
"""


def test_plugin_registers_a_turn_handler_the_core_can_find(tmp_path: Path):
    from ascent.agent.turn_handlers import get_turn_handler

    _write_plugin(tmp_path, "intaker", _TURN_PLUGIN)
    loader = PluginLoader(registry=ToolRegistry())
    try:
        loaded = loader.load([tmp_path])
        assert loaded[0].turn_handlers == ["demo_intake"]
        assert get_turn_handler("demo_intake") is not None
    finally:
        loader.unload_all()


def test_unloading_a_plugin_takes_its_turn_handler_with_it(tmp_path: Path):
    """Otherwise a stale handler would answer turns after a reload."""
    from ascent.agent.turn_handlers import get_turn_handler

    _write_plugin(tmp_path, "intaker", _TURN_PLUGIN)
    loader = PluginLoader(registry=ToolRegistry())
    loader.load([tmp_path])
    loader.unload_all()

    assert get_turn_handler("demo_intake") is None


def test_a_failed_register_rolls_back_the_turn_handler_too(tmp_path: Path):
    """A half-registered plugin must leave nothing of itself behind."""
    from ascent.agent.turn_handlers import get_turn_handler

    _write_plugin(
        tmp_path,
        "halfway",
        """\
        async def handle_turn(ctx, message, *, profile, session):
            return {"handled": True, "reply": "x"}

        def register(ctx):
            ctx.register_turn_handler("halfway_intake", handle_turn)
            raise RuntimeError("register blew up after the handler")
        """,
    )
    loader = PluginLoader(registry=ToolRegistry())
    try:
        assert loader.load([tmp_path]) == []
        assert get_turn_handler("halfway_intake") is None
    finally:
        loader.unload_all()


# ---------------------------------------------------------------------------
# hermes_constants shim
# ---------------------------------------------------------------------------


def test_hermes_home_resolution(monkeypatch, tmp_path: Path):
    install_hermes_compat()
    import hermes_constants  # noqa: PLC0415 - provided by the shim or the real package

    monkeypatch.setenv("HERMES_HOME", str(tmp_path / "h"))
    monkeypatch.setenv("ASCENT_HOME", str(tmp_path / "a"))
    assert Path(hermes_constants.get_hermes_home()) == tmp_path / "h"
    monkeypatch.delenv("HERMES_HOME")
    if getattr(hermes_constants, "__ascent_shim__", False):
        assert Path(hermes_constants.get_hermes_home()) == tmp_path / "a"
        monkeypatch.delenv("ASCENT_HOME")
        assert Path(hermes_constants.get_hermes_home()) == Path.home() / ".ascent"
    else:  # pragma: no cover - only when a real hermes-agent is importable
        pytest.skip("real hermes_constants present; shim fallback not exercised")
