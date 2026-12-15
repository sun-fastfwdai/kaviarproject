"""MCP client — ported (lean slice) from hermes-agent ``tools/mcp_tool.py``.

Connects to external MCP servers (stdio / Streamable HTTP / SSE), discovers
their tools, and registers them into the Ascent tool registry so the agent
loop can call them like any builtin. Config is a JSON or YAML file pointed at
by ``ASCENT_MCP_CONFIG`` (Hermes-compatible ``mcp_servers:`` shape).

Upstream is ~6.4k LOC (OAuth, sampling, elicitation, OSV malware preflight,
stdio watchdog, image/audio MEDIA cache, circuit-breaker half-open, …). This
MVP keeps the load-bearing spine:

    load config → connect → list_tools → registry.register(mcp__server__tool)
    → async handler proxies session.call_tool → shutdown

Ascent handlers are already async, so we keep each server as a long-lived
asyncio Task on the gateway loop (no Hermes background-thread bridge).

Optional: install the SDK with ``pip install 'ascent[mcp]'``. Without it (or
with an empty/missing config) discovery is a no-op.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import re
import shutil
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Optional
from urllib.parse import urlparse

from .registry import ToolContext, registry, tool_error

logger = logging.getLogger("ascent.tools.mcp")

# ---------------------------------------------------------------------------
# Optional MCP SDK
# ---------------------------------------------------------------------------

_MCP_AVAILABLE = False
_MCP_HTTP_AVAILABLE = False
_MCP_NEW_HTTP = False
ClientSession = None  # type: ignore[assignment]
StdioServerParameters = None  # type: ignore[assignment]
stdio_client = None  # type: ignore[assignment]
streamablehttp_client = None  # type: ignore[assignment]
sse_client = None  # type: ignore[assignment]
LATEST_PROTOCOL_VERSION = "2024-11-05"

try:
    from mcp import ClientSession as _ClientSession
    from mcp import StdioServerParameters as _StdioServerParameters
    from mcp.client.stdio import stdio_client as _stdio_client

    ClientSession = _ClientSession
    StdioServerParameters = _StdioServerParameters
    stdio_client = _stdio_client
    _MCP_AVAILABLE = True
    try:
        from mcp.client.streamable_http import streamablehttp_client as _http

        streamablehttp_client = _http
        _MCP_HTTP_AVAILABLE = True
        _MCP_NEW_HTTP = False
    except ImportError:
        try:
            from mcp.client.streamable_http import streamable_http_client as _http

            streamablehttp_client = _http
            _MCP_HTTP_AVAILABLE = True
            _MCP_NEW_HTTP = True
        except ImportError:
            logger.debug("mcp.client.streamable_http not available")
    try:
        from mcp.types import LATEST_PROTOCOL_VERSION as _LPV

        LATEST_PROTOCOL_VERSION = _LPV
    except ImportError:
        pass
    try:
        from mcp.client.sse import sse_client as _sse_client

        sse_client = _sse_client
    except ImportError:
        logger.debug("mcp.client.sse not available — SSE transport disabled")
except ImportError:
    logger.debug("mcp SDK not installed — MCP discovery will be a no-op")


_SAFE_ENV_KEYS = {
    "PATH",
    "HOME",
    "USER",
    "LOGNAME",
    "SHELL",
    "TMPDIR",
    "TEMP",
    "TMP",
    "LANG",
    "LC_ALL",
    "LC_CTYPE",
    "TERM",
    "COLORTERM",
    "NODE_PATH",
    "npm_config_prefix",
}
_SAFE_ENV_KEYS_CASE_INSENSITIVE = {k.upper() for k in _SAFE_ENV_KEYS}
_CREDENTIAL_PATTERN = re.compile(
    r"(?i)(api[_-]?key|token|secret|password|authorization|bearer)\s*[:=]\s*\S+"
)
_ENV_VAR_PATTERN = re.compile(r"\$\{([A-Za-z_][A-Za-z0-9_]*)\}|\$([A-Za-z_][A-Za-z0-9_]*)")
_MCP_LIST_MAX_PAGES = 50
MCP_TOOL_NAME_PREFIX = "mcp__"
_MCP_NAME_DELIM = "__"

# Module state — servers kept alive for the gateway process lifetime.
_servers: dict[str, "MCPServerConnection"] = {}
_registered_names: list[str] = []
_lock = asyncio.Lock()


def sanitize_mcp_name_component(value: str) -> str:
    """Sanitize a server/tool name component for provider-safe tool names."""
    return re.sub(r"[^A-Za-z0-9_]", "_", str(value or ""))


def mcp_prefixed_tool_name(server_name: str, tool_name: str) -> str:
    """Build ``mcp__<server>__<tool>`` (Claude Code / Hermes / OpenCode convention)."""
    return (
        f"{MCP_TOOL_NAME_PREFIX}"
        f"{sanitize_mcp_name_component(server_name)}"
        f"{_MCP_NAME_DELIM}"
        f"{sanitize_mcp_name_component(tool_name)}"
    )


def mcp_tool_names() -> list[str]:
    """Names currently registered from MCP servers (for the agent tool allowlist)."""
    return list(_registered_names)


def _sanitize_error(text: str) -> str:
    return _CREDENTIAL_PATTERN.sub(r"\1=[REDACTED]", text)


def _interpolate_env_vars(value: Any) -> Any:
    """Replace ``$VAR`` / ``${VAR}`` in strings (and nested dict/list values)."""

    def _repl(match: re.Match[str]) -> str:
        name = match.group(1) or match.group(2)
        return os.environ.get(name, match.group(0))

    if isinstance(value, str):
        return _ENV_VAR_PATTERN.sub(_repl, value)
    if isinstance(value, dict):
        return {k: _interpolate_env_vars(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_interpolate_env_vars(v) for v in value]
    return value


def _build_safe_env(user_env: Optional[dict]) -> dict[str, str]:
    """Filtered env for stdio subprocesses — baseline + explicit user overrides."""
    env: dict[str, str] = {}
    for key, value in os.environ.items():
        if (
            key in _SAFE_ENV_KEYS
            or key.upper() in _SAFE_ENV_KEYS_CASE_INSENSITIVE
            or key.startswith("XDG_")
        ):
            env[key] = value
    if user_env:
        for k, v in user_env.items():
            env[str(k)] = str(v)
    return env


def _resolve_stdio_command(command: str, env: dict[str, str]) -> str:
    resolved = os.path.expanduser(str(command).strip())
    if os.sep in resolved:
        return resolved
    path_arg = env.get("PATH")
    which_hit = shutil.which(resolved, path=path_arg)
    if which_hit:
        return which_hit
    if resolved in {"npx", "npm", "node"}:
        for candidate in (
            Path.home() / ".local" / "bin" / resolved,
            Path("/usr/local/bin") / resolved,
            Path("/opt/homebrew/bin") / resolved,
        ):
            if candidate.is_file() and os.access(candidate, os.X_OK):
                return str(candidate)
    return resolved


def _normalize_mcp_input_schema(schema: dict | None) -> dict[str, Any]:
    """Normalize MCP JSON Schema for OpenAI/Anthropic tool-calling."""
    if not schema:
        return {"type": "object", "properties": {}}

    def _rewrite_local_refs(node: Any) -> Any:
        if isinstance(node, dict):
            normalized: dict[str, Any] = {}
            for key, value in node.items():
                if key in ("properties", "patternProperties") and isinstance(value, dict):
                    normalized[key] = {
                        prop_name: _rewrite_local_refs(prop_schema)
                        for prop_name, prop_schema in value.items()
                    }
                else:
                    out_key = "$defs" if key == "definitions" else key
                    normalized[out_key] = _rewrite_local_refs(value)
            ref = normalized.get("$ref")
            if isinstance(ref, str) and ref.startswith("#/definitions/"):
                normalized["$ref"] = "#/$defs/" + ref[len("#/definitions/") :]
            return normalized
        if isinstance(node, list):
            return [_rewrite_local_refs(item) for item in node]
        return node

    def _repair(node: Any) -> Any:
        if isinstance(node, list):
            return [_repair(item) for item in node]
        if not isinstance(node, dict):
            return node
        out = {k: _repair(v) for k, v in node.items()}
        # Collapse nullable anyOf unions (Anthropic rejects null branches).
        any_of = out.get("anyOf")
        if isinstance(any_of, list):
            non_null = [b for b in any_of if not (isinstance(b, dict) and b.get("type") == "null")]
            if len(non_null) == 1 and len(any_of) == 2:
                merged = dict(non_null[0]) if isinstance(non_null[0], dict) else {"type": "string"}
                for k, v in out.items():
                    if k not in {"anyOf", "type"} and k not in merged:
                        merged[k] = v
                out = merged
        if out.get("type") is None and ("properties" in out or "required" in out):
            out["type"] = "object"
        if out.get("type") == "object":
            props = out.get("properties")
            if not isinstance(props, dict):
                props = {}
                out["properties"] = props
            required = out.get("required")
            if isinstance(required, list):
                out["required"] = [r for r in required if isinstance(r, str) and r in props]
        return out

    return _repair(_rewrite_local_refs(schema))


def _normalize_name_filter(value: Any) -> set[str]:
    if value is None:
        return set()
    if isinstance(value, str):
        return {value} if value else set()
    if isinstance(value, list):
        return {str(v) for v in value if v}
    return set()


def _matches_name_filter(tool_name: str, patterns: set[str]) -> bool:
    import fnmatch

    for pattern in patterns:
        if fnmatch.fnmatch(tool_name, pattern) or tool_name == pattern:
            return True
    return False


async def _paginate_full_list(list_method: Any, items_attr: str, server_name: str) -> list:
    items: list = []
    cursor = None
    for _ in range(_MCP_LIST_MAX_PAGES):
        result = await (list_method(cursor=cursor) if cursor else list_method())
        items.extend(getattr(result, items_attr, None) or [])
        cursor = getattr(result, "nextCursor", None)
        if not isinstance(cursor, str) or not cursor:
            break
    else:
        logger.warning(
            "MCP server '%s': %s pagination exceeded %d pages; truncating at %d",
            server_name,
            items_attr,
            _MCP_LIST_MAX_PAGES,
            len(items),
        )
    return items


def _render_call_result(result: Any, server_name: str) -> str:
    """Turn an MCP CallToolResult into a JSON/string the LLM can read."""
    if getattr(result, "isError", False):
        error_text = ""
        for block in getattr(result, "content", None) or []:
            if getattr(block, "text", None):
                error_text += block.text
        return tool_error(_sanitize_error(error_text or "MCP tool returned an error"))

    parts: list[str] = []
    for block in getattr(result, "content", None) or []:
        if getattr(block, "text", None):
            parts.append(block.text)
            continue
        block_type = getattr(block, "type", None) or type(block).__name__
        if block_type in {"image", "audio"}:
            parts.append(f"[{block_type} content from MCP server '{server_name}']")
            continue
        resource = getattr(block, "resource", None)
        if resource is not None and getattr(resource, "text", None):
            parts.append(str(resource.text))
            continue
        uri = getattr(block, "uri", None)
        if uri:
            parts.append(f"[resource {uri}]")
    # Prefer structuredContent when present and no text was emitted.
    structured = getattr(result, "structuredContent", None)
    if structured is not None and not parts:
        try:
            return json.dumps(structured, ensure_ascii=False, default=str)
        except (TypeError, ValueError):
            pass
    text = "\n".join(parts).strip()
    return text if text else json.dumps({"status": "ok", "content": []}, ensure_ascii=False)


# ---------------------------------------------------------------------------
# Config loading
# ---------------------------------------------------------------------------


def load_mcp_config(path: str | None) -> dict[str, dict]:
    """Load ``mcp_servers`` from a JSON or YAML file. Empty dict if unset/missing."""
    if not path:
        return {}
    file_path = Path(os.path.expanduser(path))
    if not file_path.is_file():
        logger.warning("ASCENT_MCP_CONFIG path does not exist: %s", file_path)
        return {}
    raw_text = file_path.read_text(encoding="utf-8")
    data: Any
    suffix = file_path.suffix.lower()
    if suffix in {".yaml", ".yml"}:
        try:
            import yaml  # type: ignore[import-untyped]
        except ImportError as exc:
            raise RuntimeError(
                "ASCENT_MCP_CONFIG is YAML but PyYAML is not installed. "
                "Use a .json file or `pip install 'ascent[mcp]'`."
            ) from exc
        data = yaml.safe_load(raw_text) or {}
    else:
        data = json.loads(raw_text)

    if not isinstance(data, dict):
        raise RuntimeError(f"MCP config root must be an object: {file_path}")

    servers = data.get("mcp_servers", data)
    if not isinstance(servers, dict):
        raise RuntimeError(f"mcp_servers must be an object: {file_path}")

    out: dict[str, dict] = {}
    for name, cfg in servers.items():
        if not isinstance(cfg, dict):
            logger.warning("Skipping MCP server '%s': config is not an object", name)
            continue
        if cfg.get("enabled") is False:
            continue
        out[str(name)] = _interpolate_env_vars(cfg)
    return out


# ---------------------------------------------------------------------------
# Per-server connection
# ---------------------------------------------------------------------------


@dataclass
class MCPServerConnection:
    """One MCP server kept alive as an asyncio Task on the gateway loop."""

    name: str
    config: dict[str, Any]
    session: Any = None
    initialize_result: Any = None
    tools: list[Any] = field(default_factory=list)
    tool_timeout: float = 120.0
    registered_names: list[str] = field(default_factory=list)
    _ready: asyncio.Event = field(default_factory=asyncio.Event)
    _shutdown: asyncio.Event = field(default_factory=asyncio.Event)
    _error: Optional[BaseException] = None
    _task: Optional[asyncio.Task] = None
    _rpc_lock: asyncio.Lock = field(default_factory=asyncio.Lock)

    async def start(self) -> None:
        self.tool_timeout = float(self.config.get("timeout", 120))
        self._task = asyncio.create_task(self._run(), name=f"mcp:{self.name}")
        connect_timeout = float(self.config.get("connect_timeout", 60))
        try:
            await asyncio.wait_for(self._ready.wait(), timeout=connect_timeout)
        except asyncio.TimeoutError as exc:
            self._shutdown.set()
            raise TimeoutError(
                f"MCP server '{self.name}' did not become ready within {connect_timeout}s"
            ) from exc
        if self._error is not None:
            raise RuntimeError(f"MCP server '{self.name}' failed: {self._error}") from self._error

    async def shutdown(self) -> None:
        self._shutdown.set()
        if self._task is not None:
            try:
                await asyncio.wait_for(self._task, timeout=10)
            except (asyncio.TimeoutError, asyncio.CancelledError):
                self._task.cancel()
                try:
                    await self._task
                except (asyncio.CancelledError, Exception):  # noqa: BLE001
                    pass
            self._task = None
        self.session = None

    async def call_tool(self, tool_name: str, arguments: dict[str, Any]) -> str:
        if self.session is None:
            return tool_error(f"MCP server '{self.name}' is not connected")
        try:
            async with self._rpc_lock:
                result = await asyncio.wait_for(
                    self.session.call_tool(tool_name, arguments=arguments),
                    timeout=self.tool_timeout,
                )
            return _render_call_result(result, self.name)
        except Exception as exc:  # noqa: BLE001
            return tool_error(_sanitize_error(f"MCP call failed: {exc}"))

    async def _run(self) -> None:
        try:
            if "url" in self.config:
                await self._run_http()
            else:
                await self._run_stdio()
        except asyncio.CancelledError:
            raise
        except Exception as exc:  # noqa: BLE001
            self._error = exc
            logger.exception("MCP server '%s' crashed", self.name)
            self._ready.set()

    async def _hold_until_shutdown(self) -> None:
        await self._shutdown.wait()

    async def _discover_and_signal(self, session: Any) -> None:
        self.session = session
        if hasattr(session, "list_tools"):
            async with self._rpc_lock:
                self.tools = await _paginate_full_list(session.list_tools, "tools", self.name)
        self._ready.set()
        await self._hold_until_shutdown()

    async def _run_stdio(self) -> None:
        if not _MCP_AVAILABLE or stdio_client is None or ClientSession is None:
            raise ImportError(
                f"MCP server '{self.name}' requires the 'mcp' package. "
                "Install with: pip install 'ascent[mcp]'"
            )
        command = self.config.get("command")
        if not command:
            raise ValueError(f"MCP server '{self.name}' has no 'command'")
        args = list(self.config.get("args") or [])
        safe_env = _build_safe_env(self.config.get("env"))
        command = _resolve_stdio_command(str(command), safe_env)
        params = StdioServerParameters(
            command=command,
            args=args,
            env=safe_env or None,
            encoding_error_handler="replace",
        )
        # stderr → /dev/null so Slack/TUI aren't corrupted by FastMCP banners.
        errlog = open(os.devnull, "w", encoding="utf-8")  # noqa: SIM115
        try:
            async with stdio_client(params, errlog=errlog) as (read_stream, write_stream):
                async with ClientSession(read_stream, write_stream) as session:
                    connect_timeout = float(self.config.get("connect_timeout", 60))
                    self.initialize_result = await asyncio.wait_for(
                        session.initialize(), timeout=connect_timeout
                    )
                    await self._discover_and_signal(session)
        finally:
            errlog.close()

    async def _run_http(self) -> None:
        if not _MCP_HTTP_AVAILABLE or streamablehttp_client is None or ClientSession is None:
            raise ImportError(
                f"MCP server '{self.name}' needs HTTP transport; upgrade the mcp package."
            )
        url = str(self.config["url"])
        parsed = urlparse(url)
        if parsed.scheme not in {"http", "https"}:
            raise ValueError(f"MCP server '{self.name}': invalid url {url!r}")

        headers = dict(self.config.get("headers") or {})
        if not any(k.lower() == "mcp-protocol-version" for k in headers):
            headers["mcp-protocol-version"] = LATEST_PROTOCOL_VERSION
        connect_timeout = float(self.config.get("connect_timeout", 60))

        if self.config.get("transport") == "sse":
            if sse_client is None:
                raise ImportError(
                    f"MCP server '{self.name}' needs SSE transport; upgrade the mcp package."
                )
            async with sse_client(
                url=url,
                headers=headers or None,
                timeout=connect_timeout,
                sse_read_timeout=300.0,
            ) as (read_stream, write_stream):
                async with ClientSession(read_stream, write_stream) as session:
                    self.initialize_result = await asyncio.wait_for(
                        session.initialize(), timeout=connect_timeout
                    )
                    await self._discover_and_signal(session)
            return

        # Streamable HTTP
        http_kwargs: dict[str, Any] = {"headers": headers or None}
        if _MCP_NEW_HTTP:
            import httpx

            # Newer SDK builds an httpx client internally; pass timeout via kwargs when supported.
            http_kwargs["timeout"] = httpx.Timeout(connect_timeout, read=300.0)
        async with streamablehttp_client(url, **http_kwargs) as streams:
            # SDK returns (read, write) or (read, write, get_session_id)
            read_stream, write_stream = streams[0], streams[1]
            async with ClientSession(read_stream, write_stream) as session:
                self.initialize_result = await asyncio.wait_for(
                    session.initialize(), timeout=connect_timeout
                )
                await self._discover_and_signal(session)


# ---------------------------------------------------------------------------
# Registration into the Ascent registry
# ---------------------------------------------------------------------------


def _should_register_tool(tool_name: str, config: dict) -> bool:
    tools_filter = config.get("tools") or {}
    include_set = _normalize_name_filter(tools_filter.get("include"))
    exclude_set = _normalize_name_filter(tools_filter.get("exclude"))
    if include_set:
        return _matches_name_filter(tool_name, include_set)
    if exclude_set:
        return not _matches_name_filter(tool_name, exclude_set)
    return True


def _mcp_tool_input_schema(mcp_tool: Any) -> dict | None:
    """Read a tool's JSON Schema from either SDK naming convention."""
    schema = getattr(mcp_tool, "inputSchema", None)
    if schema is None:
        schema = getattr(mcp_tool, "input_schema", None)
    if schema is None and hasattr(mcp_tool, "model_dump"):
        dumped = mcp_tool.model_dump(mode="json", by_alias=False)
        schema = dumped.get("inputSchema") or dumped.get("input_schema")
    return schema if isinstance(schema, dict) else None


def _convert_mcp_schema(server_name: str, mcp_tool: Any) -> dict[str, Any]:
    return {
        "name": mcp_prefixed_tool_name(server_name, mcp_tool.name),
        "description": mcp_tool.description
        or f"MCP tool {mcp_tool.name} from {server_name}",
        "parameters": _normalize_mcp_input_schema(_mcp_tool_input_schema(mcp_tool)),
    }


def _make_tool_handler(server: MCPServerConnection, remote_tool_name: str):
    async def _handler(args: dict[str, Any], ctx: ToolContext) -> str:  # noqa: ARG001
        return await server.call_tool(remote_tool_name, args or {})

    return _handler


def _register_server_tools(server: MCPServerConnection) -> list[str]:
    """Register discovered tools into the shared registry. Returns prefixed names."""
    toolset_name = f"mcp-{server.name}"
    registered: list[str] = []

    for mcp_tool in server.tools:
        if not _should_register_tool(mcp_tool.name, server.config):
            logger.debug(
                "MCP server '%s': skipping tool '%s' (filtered)",
                server.name,
                mcp_tool.name,
            )
            continue
        schema = _convert_mcp_schema(server.name, mcp_tool)
        prefixed = schema["name"]
        if registry.has(prefixed):
            existing = registry.get_toolset(prefixed)
            if existing and not existing.startswith("mcp-"):
                logger.warning(
                    "MCP server '%s': tool '%s' collides with builtin toolset '%s' — skipping",
                    server.name,
                    prefixed,
                    existing,
                )
                continue
        registry.register(
            name=prefixed,
            toolset=toolset_name,
            schema=schema,
            handler=_make_tool_handler(server, mcp_tool.name),
            emoji="🔌",
        )
        registered.append(prefixed)

    # Utility wrappers only when the server advertised the capability AND
    # config.utilities is not explicitly false (default: on when advertised).
    if server.config.get("utilities", True):
        for util_name, description, params, remote_call in _utility_specs(server):
            prefixed = mcp_prefixed_tool_name(server.name, util_name)
            if registry.has(prefixed) and not (registry.get_toolset(prefixed) or "").startswith("mcp-"):
                continue

            async def _util_handler(
                args: dict[str, Any],
                ctx: ToolContext,  # noqa: ARG001
                _call=remote_call,
            ) -> str:
                try:
                    return await _call(args or {})
                except Exception as exc:  # noqa: BLE001
                    return tool_error(_sanitize_error(str(exc)))

            registry.register(
                name=prefixed,
                toolset=toolset_name,
                schema={"name": prefixed, "description": description, "parameters": params},
                handler=_util_handler,
                emoji="🔌",
            )
            registered.append(prefixed)

    server.registered_names = registered
    return registered


def _server_advertises(server: MCPServerConnection, capability: str) -> bool:
    """Return True when InitializeResult.capabilities.<capability> is present.

    If we have no initialize_result (tests / legacy), return False so we don't
    register utility tools that the server may not implement.
    """
    init = server.initialize_result
    caps = getattr(init, "capabilities", None) if init is not None else None
    if caps is None:
        return False
    return getattr(caps, capability, None) is not None


def _utility_specs(server: MCPServerConnection) -> list[tuple[str, str, dict, Any]]:
    """Optional list/read resources + list/get prompts, gated on capabilities."""
    session = server.session
    if session is None:
        return []
    specs: list[tuple[str, str, dict, Any]] = []
    timeout = server.tool_timeout

    if _server_advertises(server, "resources") and hasattr(session, "list_resources"):

        async def _list_resources(args: dict) -> str:  # noqa: ARG001
            async with server._rpc_lock:
                items = await asyncio.wait_for(
                    _paginate_full_list(session.list_resources, "resources", server.name),
                    timeout=timeout,
                )
            payload = [
                {
                    "uri": getattr(r, "uri", None),
                    "name": getattr(r, "name", None),
                    "description": getattr(r, "description", None),
                    "mimeType": getattr(r, "mimeType", None),
                }
                for r in items
            ]
            return json.dumps({"resources": payload}, ensure_ascii=False, default=str)

        specs.append(
            (
                "list_resources",
                f"List available resources from MCP server '{server.name}'",
                {"type": "object", "properties": {}},
                _list_resources,
            )
        )

        async def _read_resource(args: dict) -> str:
            uri = (args.get("uri") or "").strip()
            if not uri:
                return tool_error("`uri` is required.")
            async with server._rpc_lock:
                result = await asyncio.wait_for(session.read_resource(uri), timeout=timeout)
            contents = []
            for block in getattr(result, "contents", None) or []:
                contents.append(
                    {
                        "uri": getattr(block, "uri", None),
                        "mimeType": getattr(block, "mimeType", None),
                        "text": getattr(block, "text", None),
                    }
                )
            return json.dumps({"contents": contents}, ensure_ascii=False, default=str)

        specs.append(
            (
                "read_resource",
                f"Read a resource by URI from MCP server '{server.name}'",
                {
                    "type": "object",
                    "properties": {"uri": {"type": "string", "description": "Resource URI"}},
                    "required": ["uri"],
                },
                _read_resource,
            )
        )

    if _server_advertises(server, "prompts") and hasattr(session, "list_prompts"):

        async def _list_prompts(args: dict) -> str:  # noqa: ARG001
            async with server._rpc_lock:
                items = await asyncio.wait_for(
                    _paginate_full_list(session.list_prompts, "prompts", server.name),
                    timeout=timeout,
                )
            payload = [
                {
                    "name": getattr(p, "name", None),
                    "description": getattr(p, "description", None),
                }
                for p in items
            ]
            return json.dumps({"prompts": payload}, ensure_ascii=False, default=str)

        specs.append(
            (
                "list_prompts",
                f"List available prompts from MCP server '{server.name}'",
                {"type": "object", "properties": {}},
                _list_prompts,
            )
        )

        async def _get_prompt(args: dict) -> str:
            name = (args.get("name") or "").strip()
            if not name:
                return tool_error("`name` is required.")
            arguments = args.get("arguments") if isinstance(args.get("arguments"), dict) else None
            async with server._rpc_lock:
                result = await asyncio.wait_for(
                    session.get_prompt(name, arguments=arguments),
                    timeout=timeout,
                )
            messages = []
            for msg in getattr(result, "messages", None) or []:
                messages.append(
                    {
                        "role": getattr(msg, "role", None),
                        "content": getattr(getattr(msg, "content", None), "text", None)
                        or str(getattr(msg, "content", "")),
                    }
                )
            return json.dumps(
                {
                    "description": getattr(result, "description", None),
                    "messages": messages,
                },
                ensure_ascii=False,
                default=str,
            )

        specs.append(
            (
                "get_prompt",
                f"Get a prompt by name from MCP server '{server.name}'",
                {
                    "type": "object",
                    "properties": {
                        "name": {"type": "string"},
                        "arguments": {"type": "object", "additionalProperties": True},
                    },
                    "required": ["name"],
                },
                _get_prompt,
            )
        )

    # Honour config.tools include/exclude for utility names too.
    return [s for s in specs if _should_register_tool(s[0], server.config)]

# ---------------------------------------------------------------------------
# Public API
# ---------------------------------------------------------------------------


async def discover_mcp_tools(config_path: str | None) -> list[str]:
    """Load config, connect servers, register tools. Idempotent for already-up servers.

    Safe when the ``mcp`` package is missing or no config is set (returns []).
    """
    global _registered_names

    if not _MCP_AVAILABLE:
        if config_path:
            logger.warning(
                "ASCENT_MCP_CONFIG is set but the 'mcp' package is not installed. "
                "Run: pip install 'ascent[mcp]'"
            )
        return []

    servers_cfg = load_mcp_config(config_path)
    if not servers_cfg:
        return list(_registered_names)

    async with _lock:
        all_names: list[str] = list(_registered_names)
        for name, cfg in servers_cfg.items():
            if name in _servers:
                continue
            server = MCPServerConnection(name=name, config=cfg)
            try:
                await server.start()
            except Exception:  # noqa: BLE001
                logger.exception("Failed to connect MCP server '%s'", name)
                try:
                    await server.shutdown()
                except Exception:  # noqa: BLE001
                    pass
                continue
            _servers[name] = server
            names = _register_server_tools(server)
            all_names.extend(names)
            transport = "HTTP" if "url" in cfg else "stdio"
            logger.info(
                "MCP server '%s' (%s): registered %d tool(s): %s",
                name,
                transport,
                len(names),
                ", ".join(names) or "(none)",
            )
        # Dedupe while preserving order.
        deduped: list[str] = []
        seen: set[str] = set()
        for n in all_names:
            if n not in seen:
                seen.add(n)
                deduped.append(n)
        _registered_names = deduped
        return list(_registered_names)


async def shutdown_mcp_servers() -> None:
    """Tear down every connected MCP server and deregister its tools."""
    global _registered_names
    async with _lock:
        for name, server in list(_servers.items()):
            for tool_name in server.registered_names:
                registry.unregister(tool_name)
            try:
                await server.shutdown()
            except Exception:  # noqa: BLE001
                logger.exception("Error shutting down MCP server '%s'", name)
            _servers.pop(name, None)
        _registered_names = []


def get_mcp_status() -> list[dict[str, Any]]:
    """Snapshot for logging / future /status enrichment."""
    out = []
    for name, server in _servers.items():
        out.append(
            {
                "name": name,
                "connected": server.session is not None,
                "tools": list(server.registered_names),
                "transport": "http" if "url" in server.config else "stdio",
            }
        )
    return out
