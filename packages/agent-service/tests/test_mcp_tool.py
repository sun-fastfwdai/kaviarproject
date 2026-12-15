"""MCP client unit tests — naming, schema normalize, config, fake registration.

No live MCP server / network required. Discovery with a missing SDK or empty
config is a no-op.
"""

from __future__ import annotations

import asyncio
import inspect
import json
import os
import sys
import tempfile
from types import SimpleNamespace

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))
sys.path.insert(0, os.path.dirname(__file__))

from fakes import FakeStore  # noqa: E402

from ascent.tools import ToolContext, registry  # noqa: E402
from ascent.tools import mcp_tool as mcp  # noqa: E402


def test_mcp_prefixed_tool_name() -> None:
    assert mcp.mcp_prefixed_tool_name("github", "create_issue") == "mcp__github__create_issue"
    assert mcp.mcp_prefixed_tool_name("my-server", "list-files") == "mcp__my_server__list_files"


def test_normalize_schema_promotes_definitions_and_prunes_required() -> None:
    schema = {
        "type": "object",
        "properties": {
            "id": {"$ref": "#/definitions/Id"},
            "extra": {"type": "string"},
        },
        "required": ["id", "missing"],
        "definitions": {"Id": {"type": "string"}},
    }
    out = mcp._normalize_mcp_input_schema(schema)
    assert "$defs" in out and "definitions" not in out
    assert out["properties"]["id"]["$ref"] == "#/$defs/Id"
    assert out["required"] == ["id"]


def test_convert_mcp_schema_reads_snake_case_input_schema() -> None:
    tool = SimpleNamespace(
        name="discover_creators",
        description="Search creators",
        input_schema={
            "type": "object",
            "properties": {"platform": {"type": "string"}},
            "required": ["platform"],
        },
    )
    schema = mcp._convert_mcp_schema("influencers-club", tool)
    assert schema["name"] == "mcp__influencers_club__discover_creators"
    assert schema["parameters"]["properties"]["platform"]["type"] == "string"
    assert schema["parameters"]["required"] == ["platform"]


def test_convert_mcp_schema_reads_camel_case_inputSchema() -> None:
    tool = SimpleNamespace(
        name="ping",
        description="Ping",
        inputSchema={
            "type": "object",
            "properties": {"msg": {"type": "string"}},
            "required": ["msg"],
        },
    )
    schema = mcp._convert_mcp_schema("echo", tool)
    assert schema["parameters"]["properties"]["msg"]["type"] == "string"


def test_load_mcp_config_json_with_env_interpolation() -> None:
    os.environ["ASCENT_TEST_MCP_TOKEN"] = "secret-token"
    try:
        with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as fh:
            json.dump(
                {
                    "mcp_servers": {
                        "remote": {
                            "url": "https://example.com/mcp",
                            "headers": {"Authorization": "Bearer $ASCENT_TEST_MCP_TOKEN"},
                            "enabled": True,
                        },
                        "off": {"command": "npx", "enabled": False},
                    }
                },
                fh,
            )
            path = fh.name
        servers = mcp.load_mcp_config(path)
        assert "remote" in servers and "off" not in servers
        assert servers["remote"]["headers"]["Authorization"] == "Bearer secret-token"
    finally:
        os.environ.pop("ASCENT_TEST_MCP_TOKEN", None)
        try:
            os.unlink(path)
        except OSError:
            pass


def test_load_mcp_config_missing_or_empty() -> None:
    assert mcp.load_mcp_config(None) == {}
    assert mcp.load_mcp_config("/nonexistent/mcp.json") == {}


async def test_discover_noop_without_config() -> None:
    names = await mcp.discover_mcp_tools(None)
    assert names == []


async def test_register_fake_mcp_tool_and_dispatch() -> None:
    """Simulate what discover does after list_tools: register + call via registry."""
    store = FakeStore()
    ctx = ToolContext(
        session_key="k",
        session_id="s",
        campaign_id=None,
        store=store,
        skills_dir="/nonexistent",
    )

    calls: list[tuple[str, dict]] = []

    class _FakeSession:
        async def call_tool(self, name: str, arguments: dict | None = None):
            calls.append((name, arguments or {}))
            return SimpleNamespace(
                isError=False,
                content=[SimpleNamespace(text=json.dumps({"ok": True, "echo": arguments}))],
                structuredContent=None,
            )

    server = mcp.MCPServerConnection(name="echo", config={})
    server.session = _FakeSession()
    server.tools = [
        SimpleNamespace(
            name="ping",
            description="Echo ping",
            inputSchema={
                "type": "object",
                "properties": {"msg": {"type": "string"}},
                "required": ["msg"],
            },
        )
    ]
    registered = mcp._register_server_tools(server)
    assert registered == ["mcp__echo__ping"]
    assert registry.has("mcp__echo__ping")
    assert registry.get_toolset("mcp__echo__ping") == "mcp-echo"

    # Track for cleanup / allowlist helpers.
    mcp._registered_names = list(registered)
    mcp._servers["echo"] = server

    try:
        result = json.loads(await registry.dispatch("mcp__echo__ping", {"msg": "hi"}, ctx))
        assert result["ok"] is True and result["echo"]["msg"] == "hi"
        assert calls == [("ping", {"msg": "hi"})]
        assert "mcp__echo__ping" in mcp.mcp_tool_names()
    finally:
        await mcp.shutdown_mcp_servers()
        assert not registry.has("mcp__echo__ping")
        assert mcp.mcp_tool_names() == []


async def test_include_exclude_filter() -> None:
    store = FakeStore()

    class _FakeSession:
        async def call_tool(self, name: str, arguments: dict | None = None):
            return SimpleNamespace(isError=False, content=[SimpleNamespace(text="ok")], structuredContent=None)

    server = mcp.MCPServerConnection(
        name="filt",
        config={"tools": {"include": ["keep_*"]}},
    )
    server.session = _FakeSession()
    server.tools = [
        SimpleNamespace(name="keep_a", description="a", inputSchema={}),
        SimpleNamespace(name="drop_b", description="b", inputSchema={}),
    ]
    names = mcp._register_server_tools(server)
    assert names == ["mcp__filt__keep_a"]
    assert registry.has("mcp__filt__keep_a")
    assert not registry.has("mcp__filt__drop_b")
    for n in names:
        registry.unregister(n)


_TESTS = [v for k, v in sorted(globals().items()) if k.startswith("test_")]


async def _main() -> None:
    for test in _TESTS:
        if inspect.iscoroutinefunction(test):
            await test()
        else:
            test()
        print(f"PASS {test.__name__}")
    print(f"\n{len(_TESTS)} passed")


if __name__ == "__main__":
    asyncio.run(_main())
