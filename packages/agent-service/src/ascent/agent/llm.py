"""LLM seam for the agent loop.

Upstream Hermes has a large provider zoo (anthropic/openai/bedrock/gemini/…) with
adapters, credential pools, and streaming. For the Ascent MVP we keep a single
narrow interface — ``LLMClient.complete(messages, tools) -> AssistantMessage`` —
with three implementations:

- ``OpenAIClient``     — OpenAI chat.completions with function tools (canonical)
- ``AnthropicClient``  — translates the OpenAI-shaped transcript to/from Anthropic
- ``ScriptedLLM``      — deterministic, offline; used by tests and ``--fake``

The canonical message shape is OpenAI's (role/content, assistant.tool_calls,
role="tool" results), matching Hermes' "OpenAI-format tool definitions".
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from typing import Any, Awaitable, Callable, Protocol


@dataclass
class ToolCall:
    id: str
    name: str
    arguments: dict[str, Any]


@dataclass
class CompletionOptions:
    """Per-call overrides for one completion.

    Additive and optional everywhere: a caller that passes nothing gets exactly
    the behaviour it got before this existed, which is what keeps the chat loop
    unchanged while extraction can ask for something stricter.

    ``temperature`` overrides the value fixed at client construction — a
    structured extraction wants 0, the conversational CM wants its configured
    default, and they must not have to share one number.

    ``force_tool`` names the tool the provider must call. Both OpenAI and
    Anthropic support this; ScriptedLLM records it so tests can assert it was
    asked for. It is a request, not a guarantee — the extractor still validates
    what comes back.
    """

    temperature: float | None = None
    force_tool: str | None = None


@dataclass
class AssistantMessage:
    """One provider turn: free text and/or a set of tool calls."""

    content: str | None = None
    tool_calls: list[ToolCall] = field(default_factory=list)

    def to_message(self) -> dict[str, Any]:
        """Render as an OpenAI-format assistant message for the transcript."""
        msg: dict[str, Any] = {"role": "assistant", "content": self.content or ""}
        if self.tool_calls:
            msg["content"] = self.content  # OpenAI permits null content alongside tool_calls
            msg["tool_calls"] = [
                {
                    "id": tc.id,
                    "type": "function",
                    "function": {
                        "name": tc.name,
                        "arguments": json.dumps(tc.arguments, ensure_ascii=False),
                    },
                }
                for tc in self.tool_calls
            ]
        return msg


class LLMClient(Protocol):
    provider_info: str

    async def complete(
        self,
        messages: list[dict[str, Any]],
        tools: list[dict[str, Any]],
        *,
        options: "CompletionOptions | None" = None,
    ) -> AssistantMessage: ...


# ---------------------------------------------------------------------------
# OpenAI
# ---------------------------------------------------------------------------


def openai_accepts_custom_temperature(model: str) -> bool:
    """Some OpenAI chat models reject any temperature except the default (1).

    Empirically: ``gpt-5-mini`` / ``gpt-5-nano`` (no dotted minor) and
    ``gpt-5.5+`` only accept the default. ``gpt-5.4*`` still takes custom
    temperatures (including 0 for extraction).
    """
    name = (model or "").lower().strip()
    # gpt-5.4-mini, gpt-5.5, gpt-5-nano, …
    dotted = re.match(r"gpt-(\d+)\.(\d+)", name)
    if dotted:
        return (int(dotted.group(1)), int(dotted.group(2))) < (5, 5)
    # gpt-5-mini / gpt-5-nano — no minor version in the slug.
    if re.match(r"gpt-5-", name):
        return False
    return True


class OpenAIClient:
    def __init__(
        self,
        model: str,
        api_key: str | None,
        base_url: str | None = None,
        timeout: float = 180.0,
        temperature: float = 0.4,
    ) -> None:
        import httpx
        from openai import AsyncOpenAI

        # The default client speaks HTTP/2. Against this network that dies as
        # "h2 connection driver error: connection reset", which the research
        # run reports as a provider connection error and the guideline step
        # then shows as failed.
        self._http = httpx.AsyncClient(http2=False, timeout=timeout)
        self._client = AsyncOpenAI(
            api_key=api_key,
            base_url=base_url,
            timeout=timeout,
            http_client=self._http,
        )
        self._model = model
        self._temperature = temperature
        self.provider_info = f"openai/{model}"

    async def complete(
        self,
        messages: list[dict[str, Any]],
        tools: list[dict[str, Any]],
        *,
        options: CompletionOptions | None = None,
    ) -> AssistantMessage:
        last: Exception | None = None
        for attempt in range(2):
            try:
                return await self._complete_once(messages, tools, options=options)
            except Exception as exc:
                last = exc
                if attempt == 0 and type(exc).__name__ in {"APIConnectionError", "APITimeoutError"}:
                    continue
                raise
        assert last is not None
        raise last

    async def _complete_once(
        self,
        messages: list[dict[str, Any]],
        tools: list[dict[str, Any]],
        *,
        options: CompletionOptions | None = None,
    ) -> AssistantMessage:
        kwargs: dict[str, Any] = {
            "model": self._model,
            "messages": messages,
        }
        if openai_accepts_custom_temperature(self._model):
            kwargs["temperature"] = (
                self._temperature
                if options is None or options.temperature is None
                else options.temperature
            )
        if tools:
            kwargs["tools"] = tools
            if options is not None and options.force_tool:
                kwargs["tool_choice"] = {
                    "type": "function",
                    "function": {"name": options.force_tool},
                }
        resp = await self._client.chat.completions.create(**kwargs)
        choice = resp.choices[0].message
        tool_calls: list[ToolCall] = []
        for tc in choice.tool_calls or []:
            try:
                args = json.loads(tc.function.arguments or "{}")
            except json.JSONDecodeError:
                args = {}
            tool_calls.append(
                ToolCall(id=tc.id, name=tc.function.name, arguments=args if isinstance(args, dict) else {})
            )
        return AssistantMessage(content=choice.content, tool_calls=tool_calls)


# ---------------------------------------------------------------------------
# Anthropic (translate the OpenAI-shaped transcript in both directions)
# ---------------------------------------------------------------------------


class AnthropicClient:
    def __init__(
        self,
        model: str,
        api_key: str | None,
        timeout: float = 180.0,
        temperature: float = 0.4,
        max_tokens: int = 4096,
    ) -> None:
        from anthropic import AsyncAnthropic

        self._client = AsyncAnthropic(api_key=api_key, timeout=timeout)
        self._model = model
        self._temperature = temperature
        self._max_tokens = max_tokens
        self.provider_info = f"anthropic/{model}"

    async def complete(
        self,
        messages: list[dict[str, Any]],
        tools: list[dict[str, Any]],
        *,
        options: CompletionOptions | None = None,
    ) -> AssistantMessage:
        system_text, anthropic_messages = _to_anthropic(messages)
        anthropic_tools = [
            {
                "name": t["function"]["name"],
                "description": t["function"].get("description", ""),
                "input_schema": t["function"].get("parameters", {"type": "object", "properties": {}}),
            }
            for t in tools
        ]
        # No temperature: the anthropic SDK (1.x) dropped sampling params from
        # messages.create, so asking for one is a TypeError, not a preference.
        kwargs: dict[str, Any] = {
            "model": self._model,
            "max_tokens": self._max_tokens,
            "messages": anthropic_messages,
        }
        if system_text:
            kwargs["system"] = system_text
        if anthropic_tools:
            kwargs["tools"] = anthropic_tools
            if options is not None and options.force_tool:
                kwargs["tool_choice"] = {"type": "tool", "name": options.force_tool}
        resp = await self._client.messages.create(**kwargs)

        text_parts: list[str] = []
        tool_calls: list[ToolCall] = []
        for block in resp.content:
            if block.type == "text":
                text_parts.append(block.text)
            elif block.type == "tool_use":
                args = block.input if isinstance(block.input, dict) else {}
                tool_calls.append(ToolCall(id=block.id, name=block.name, arguments=args))
        content = "".join(text_parts) or None
        return AssistantMessage(content=content, tool_calls=tool_calls)


def _to_anthropic(messages: list[dict[str, Any]]) -> tuple[str, list[dict[str, Any]]]:
    """Convert OpenAI-shaped messages to (system_text, anthropic_messages)."""
    system_parts: list[str] = []
    out: list[dict[str, Any]] = []
    for m in messages:
        role = m.get("role")
        if role == "system":
            if m.get("content"):
                system_parts.append(str(m["content"]))
        elif role == "user":
            out.append({"role": "user", "content": [{"type": "text", "text": str(m.get("content") or "")}]})
        elif role == "assistant":
            blocks: list[dict[str, Any]] = []
            if m.get("content"):
                blocks.append({"type": "text", "text": str(m["content"])})
            for tc in m.get("tool_calls", []) or []:
                fn = tc["function"]
                try:
                    args = json.loads(fn.get("arguments") or "{}")
                except json.JSONDecodeError:
                    args = {}
                blocks.append({"type": "tool_use", "id": tc["id"], "name": fn["name"], "input": args})
            out.append({"role": "assistant", "content": blocks or [{"type": "text", "text": ""}]})
        elif role == "tool":
            block = {
                "type": "tool_result",
                "tool_use_id": m.get("tool_call_id", ""),
                "content": str(m.get("content") or ""),
            }
            # Group consecutive tool results into the trailing user turn.
            if out and out[-1]["role"] == "user" and isinstance(out[-1]["content"], list) and all(
                b.get("type") == "tool_result" for b in out[-1]["content"]
            ):
                out[-1]["content"].append(block)
            else:
                out.append({"role": "user", "content": [block]})
    return "\n\n".join(system_parts), out


# ---------------------------------------------------------------------------
# Scripted (offline / tests)
# ---------------------------------------------------------------------------


ScriptFn = Callable[[list[dict[str, Any]]], AssistantMessage]


class ScriptedLLM:
    """Returns pre-baked AssistantMessages in order, or via a callable.

    Records every ``messages`` list it is called with so tests can assert on the
    transcript (mirrors agent-service's ScriptedReasoner.calls).
    """

    provider_info = "scripted (no LLM)"

    def __init__(self, script: list[AssistantMessage] | ScriptFn) -> None:
        self._script = script
        self._i = 0
        self.calls: list[list[dict[str, Any]]] = []
        #: Every ``CompletionOptions`` this client was asked for, in order, so a
        #: test can assert extraction really requested temperature 0.
        self.options: list[CompletionOptions | None] = []
        #: Tool schemas offered on each call.
        self.tool_sets: list[list[dict[str, Any]]] = []

    async def complete(
        self,
        messages: list[dict[str, Any]],
        tools: list[dict[str, Any]],
        *,
        options: CompletionOptions | None = None,
    ) -> AssistantMessage:
        self.calls.append(list(messages))
        self.options.append(options)
        self.tool_sets.append(list(tools))
        if callable(self._script):
            return self._script(messages)
        if self._i >= len(self._script):
            return AssistantMessage(content="(no more scripted responses)")
        msg = self._script[self._i]
        self._i += 1
        return msg


# ---------------------------------------------------------------------------
# Factory (mirrors agent-service createReasoner)
# ---------------------------------------------------------------------------


def make_llm(config: Any) -> LLMClient:
    """Build a real LLM client from Config, inferring provider from keys."""
    provider = config.llm_provider or (
        "openai" if config.openai_api_key else "anthropic" if config.anthropic_api_key else None
    )
    if provider == "openai":
        model = config.llm_model or "gpt-4o-mini"
        return OpenAIClient(
            model=model,
            api_key=config.openai_api_key,
            # An unset base URL is stored as "" by the spawn env. The client
            # treats that as a host, and the call dies as a connection error.
            base_url=config.openai_base_url or None,
            timeout=config.llm_timeout_s,
            temperature=config.llm_temperature,
        )
    if provider == "anthropic":
        model = config.llm_model or "claude-haiku-4-5-20251001"
        return AnthropicClient(
            model=model,
            api_key=config.anthropic_api_key,
            timeout=config.llm_timeout_s,
            temperature=config.llm_temperature,
        )
    raise RuntimeError(
        "No LLM configured. Set OPENAI_API_KEY or ANTHROPIC_API_KEY "
        "(optionally AGENT_LLM_PROVIDER / AGENT_LLM_MODEL)."
    )
