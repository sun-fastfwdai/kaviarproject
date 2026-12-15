"""`CompletionOptions` must translate correctly for both providers.

Extraction asks for temperature 0 and a forced tool; the conversational CM asks
for neither and must keep the behaviour it had before options existed. These
tests capture the request each client builds without sending it anywhere.
"""

from __future__ import annotations

import sys
import types
from typing import Any

import pytest
from ascent.agent.llm import (
    AnthropicClient,
    CompletionOptions,
    OpenAIClient,
    openai_accepts_custom_temperature,
)

TOOLS = [{"type": "function", "function": {"name": "record_campaign_intake", "parameters": {}}}]
MESSAGES = [{"role": "user", "content": "hello"}]


# ---------------------------------------------------------------------------
# Stub SDKs. Both clients import their SDK inside __init__, so installing a
# module in sys.modules is enough — nothing here reaches a network.
# ---------------------------------------------------------------------------


class _Recorder:
    def __init__(self, response: Any) -> None:
        self.kwargs: dict[str, Any] = {}
        self._response = response

    async def create(self, **kwargs: Any) -> Any:
        self.kwargs = kwargs
        return self._response


def _openai_response():
    message = types.SimpleNamespace(content="ok", tool_calls=[])
    return types.SimpleNamespace(choices=[types.SimpleNamespace(message=message)])


@pytest.fixture
def openai_client(monkeypatch):
    recorder = _Recorder(_openai_response())

    class AsyncOpenAI:
        def __init__(self, **_kwargs: Any) -> None:
            self.chat = types.SimpleNamespace(completions=recorder)

    monkeypatch.setitem(sys.modules, "openai", types.SimpleNamespace(AsyncOpenAI=AsyncOpenAI))
    client = OpenAIClient(model="gpt-4o-mini", api_key="sk-test", temperature=0.4)
    return client, recorder


@pytest.fixture
def anthropic_client(monkeypatch):
    recorder = _Recorder(types.SimpleNamespace(content=[]))

    class AsyncAnthropic:
        def __init__(self, **_kwargs: Any) -> None:
            self.messages = recorder

    monkeypatch.setitem(
        sys.modules, "anthropic", types.SimpleNamespace(AsyncAnthropic=AsyncAnthropic)
    )
    client = AnthropicClient(model="claude-haiku-4-5-20251001", api_key="sk-test", temperature=0.4)
    return client, recorder


# ---------------------------------------------------------------------------
# OpenAI
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_openai_keeps_its_configured_temperature_when_no_options_are_given(openai_client):
    client, recorder = openai_client
    await client.complete(MESSAGES, [])
    assert recorder.kwargs["temperature"] == 0.4
    assert "tool_choice" not in recorder.kwargs


@pytest.mark.asyncio
async def test_openai_honours_an_extraction_override(openai_client):
    client, recorder = openai_client
    await client.complete(
        MESSAGES, TOOLS, options=CompletionOptions(temperature=0.0, force_tool="record_campaign_intake")
    )
    assert recorder.kwargs["temperature"] == 0.0
    assert recorder.kwargs["tool_choice"] == {
        "type": "function",
        "function": {"name": "record_campaign_intake"},
    }


def test_gpt_55_and_newer_do_not_accept_custom_temperature():
    assert openai_accepts_custom_temperature("gpt-4.1") is True
    assert openai_accepts_custom_temperature("gpt-5.4") is True
    assert openai_accepts_custom_temperature("gpt-5.4-mini") is True
    assert openai_accepts_custom_temperature("gpt-5.4-nano") is True
    assert openai_accepts_custom_temperature("gpt-5.5") is False
    assert openai_accepts_custom_temperature("gpt-5.5-2026-04-23") is False
    assert openai_accepts_custom_temperature("gpt-5-nano") is False
    assert openai_accepts_custom_temperature("gpt-5-mini") is False


@pytest.mark.asyncio
async def test_openai_omits_temperature_for_gpt_55(monkeypatch):
    recorder = _Recorder(_openai_response())

    class AsyncOpenAI:
        def __init__(self, **_kwargs: Any) -> None:
            self.chat = types.SimpleNamespace(completions=recorder)

    monkeypatch.setitem(sys.modules, "openai", types.SimpleNamespace(AsyncOpenAI=AsyncOpenAI))
    client = OpenAIClient(model="gpt-5.5", api_key="sk-test", temperature=0.4)
    await client.complete(MESSAGES, [])
    assert "temperature" not in recorder.kwargs


@pytest.mark.asyncio
async def test_openai_does_not_force_a_tool_it_was_not_given(openai_client):
    """`tool_choice` without `tools` is a provider error, so the two travel
    together or not at all."""
    client, recorder = openai_client
    await client.complete(MESSAGES, [], options=CompletionOptions(force_tool="record_campaign_intake"))
    assert "tool_choice" not in recorder.kwargs
    assert "tools" not in recorder.kwargs


# ---------------------------------------------------------------------------
# Anthropic
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_anthropic_never_sends_temperature(anthropic_client):
    """The anthropic SDK (1.x) dropped sampling params from messages.create, so
    sending one is a TypeError — the option is swallowed, not translated."""
    client, recorder = anthropic_client
    await client.complete(MESSAGES, [])
    assert "temperature" not in recorder.kwargs
    assert "tool_choice" not in recorder.kwargs


@pytest.mark.asyncio
async def test_anthropic_uses_its_own_forced_tool_shape(anthropic_client):
    """Anthropic spells this differently from OpenAI — the translation is the
    whole reason the seam exists."""
    client, recorder = anthropic_client
    await client.complete(
        MESSAGES, TOOLS, options=CompletionOptions(temperature=0.0, force_tool="record_campaign_intake")
    )
    assert "temperature" not in recorder.kwargs
    assert recorder.kwargs["tool_choice"] == {"type": "tool", "name": "record_campaign_intake"}
    assert recorder.kwargs["tools"][0]["name"] == "record_campaign_intake"


@pytest.mark.asyncio
async def test_anthropic_does_not_force_a_tool_it_was_not_given(anthropic_client):
    client, recorder = anthropic_client
    await client.complete(MESSAGES, [], options=CompletionOptions(force_tool="record_campaign_intake"))
    assert "tool_choice" not in recorder.kwargs
    assert "tools" not in recorder.kwargs
