"""Full intake loop through the creator-campaign plugin.

ScriptedLLM plays the CM; a fake asyncpg pool plays ``campaign_briefs``.

1. kickoff → the plugin's turn handler asks for the budget, no model;
   zero DB writes
2. budget → the handler asks the offer, still no model and no write
3. offer token → campaign_brief_create → the row is the final brief
4. kickoff again over HTTP → {reply, resumed: true} with no LLM turn
"""

from __future__ import annotations

import json
import os
import sys
from pathlib import Path

import pytest
from aiohttp.test_utils import TestClient, TestServer

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))
sys.path.insert(0, os.path.dirname(__file__))

from fakes import FakeStore, profile  # noqa: E402

from ascent.agent.conversation import run_conversation  # noqa: E402
from ascent.agent.llm import AssistantMessage, ScriptedLLM, ToolCall  # noqa: E402
from ascent.platforms.http import HttpAdapter  # noqa: E402
from ascent.plugins import PluginLoader  # noqa: E402
from ascent.tools import ToolContext  # noqa: E402
from ascent.tools.registry import ToolRegistry  # noqa: E402

PKG_ROOT = Path(__file__).resolve().parents[1]
PLUGINS_DIR = PKG_ROOT / "plugins"
CAMPAIGN = "11111111-1111-1111-1111-111111111111"

PLUGIN_TOOLS = [
    "campaign_proposal_save",
    "campaign_brief_create",
    "campaign_brief_update",
    "campaign_brief_get",
]


# --- fakes -------------------------------------------------------------------


class FakeConn:
    """One campaign_briefs row worth of state, plus a write log."""

    def __init__(self):
        self.saved_intake: str | None = None
        self.writes = 0

    async def fetchrow(self, sql: str, *args):
        return {"intake": self.saved_intake} if self.saved_intake is not None else None

    async def fetch(self, sql: str, *args):
        return []

    async def execute(self, sql: str, *args):
        self.writes += 1
        if "INSERT INTO campaign_briefs" in sql:
            self.saved_intake = args[2]  # $3 = intake json
        return "INSERT 0 1"


class _Acquire:
    def __init__(self, conn):
        self._conn = conn

    async def __aenter__(self):
        return self._conn

    async def __aexit__(self, *exc):
        return False


class PooledStore(FakeStore):
    def __init__(self, conn: FakeConn):
        super().__init__()
        self._conn = conn
        self.pool = self

    def acquire(self):
        return _Acquire(self._conn)


@pytest.fixture
def loop_env(tmp_path, monkeypatch):
    monkeypatch.setenv("HERMES_HOME", str(tmp_path / "hermes-home"))
    reg = ToolRegistry()
    loader = PluginLoader(registry=reg)
    loaded = loader.load([PLUGINS_DIR], enabled=["creator-campaign"])
    assert [p.key for p in loaded] == ["creator-campaign"]
    conn = FakeConn()
    ctx = ToolContext(
        session_key="ascent:cm:http:user:u1",
        session_id="sess-loop",
        campaign_id=CAMPAIGN,
        store=PooledStore(conn),
        skills_dir=str(PKG_ROOT / "skills"),
    )
    yield reg, ctx, conn, loaded[0].module
    loader.unload_all()


def _brief(conn: FakeConn) -> dict:
    assert conn.saved_intake is not None
    return json.loads(conn.saved_intake)


async def _turn(reg: ToolRegistry, ctx: ToolContext, history: list, message: str, script: list) -> str:
    result = await run_conversation(
        llm=ScriptedLLM(script),
        tools=reg.get_definitions(PLUGIN_TOOLS),
        registry=reg,
        system_prompt="sys",
        user_message=message,
        conversation_history=list(history),
        ctx=ctx,
        max_iterations=8,
    )
    assert result["exit_reason"] == "final_text"
    history.append({"role": "user", "content": message})
    history.append({"role": "assistant", "content": result["reply"]})
    return result["reply"]


# --- the loop ----------------------------------------------------------------


PROPOSAL_V1 = (
    "Environment에서 읽었어요: Melixir는 비건 립버터를 만드는 클린뷰티 브랜드예요.\n\n"
    "예산 500만원이면 나노 크리에이터 규모가 맞아요. 인스타그램에서 릴스 1개, "
    "10월 공개를 제안합니다. 한국의 뷰티 크리에이터를 찾을게요."
)
PROPOSAL_V2 = PROPOSAL_V1.replace("나노", "마이크로")


def _all_criteria(plugin) -> dict:
    crit = {name: {"none": True} for name in plugin.brief_mod.CRITERIA_FIELDS}
    crit.update(
        {
            "market": {"countries": ["South Korea"]},
            "language": {"languages": ["ko"]},
            "creator_tier": {"tier": "micro"},
            "topics": {"hashtags": ["비건뷰티", "립케어"]},
            "content_keywords": {"keywords": ["립밤", "루틴"]},
            "bio_keywords": {"keywords": ["비건"]},
            "activity": {"posts_per_week": 1},
        }
    )
    return crit


async def test_kickoff_to_final_brief_loop(loop_env):
    reg, ctx, conn, plugin = loop_env
    history: list[dict] = []

    # 1. kickoff — code asks the budget; no model, no write.
    kickoff = profile("creator-campaign").kickoff
    result = await plugin.handle_kickoff_turn(ctx, kickoff)
    assert result == {"handled": True, "reply": plugin.BUDGET_QUESTION}
    assert conn.writes == 0  # reading state never writes
    history += [{"role": "user", "content": kickoff}, {"role": "assistant", "content": result["reply"]}]

    # 2. budget — code asks the offer. No model, no write.
    result = await plugin.handle_kickoff_turn(ctx, "예산은 500만원이에요", history=history)
    assert result["handled"] is True
    assert result["reply"] == plugin.OFFER_QUESTION
    assert conn.writes == 0
    history += [{"role": "user", "content": "예산은 500만원이에요"}, {"role": "assistant", "content": result["reply"]}]

    # 3. offer — the model writes the brief, not a proposal.
    reply = await _turn(
        reg,
        ctx,
        history,
        "offers:paid+affiliate",
        [
            AssistantMessage(
                tool_calls=[
                    ToolCall(
                        id="c1",
                        name="campaign_brief_create",
                        arguments={
                            "fields": {
                                "brand": "Melixir",
                                "product": "비건 립버터",
                                "budget": "500만원",
                                "offers": ["paid", "affiliate"],
                                "compensation": "$200 + product + commission",
                                "deliverables": "릴스 1개",
                                "timeline": "10월",
                                "disclosure": (
                                    'Put #ad in the visible part of your caption, not behind "more", '
                                    "and switch on your platform's branded-content setting."
                                ),
                                "product_url": "https://melixir.com",
                            },
                            "criteria": _all_criteria(plugin),
                            "inferred": ["brand", "product"],
                        },
                    )
                ]
            ),
            AssistantMessage(content="브리프를 카드에 올려 두었어요."),
        ],
    )
    assert conn.writes >= 2  # brief row, then the derived playbook
    assert "브랜드:" not in reply
    brief = _brief(conn)
    assert brief["status"] == "final" and brief["version"] == 1
    assert brief["fields"]["offers"] == ["paid", "affiliate"]
    assert brief["fields"]["playbook"] == "paid_collab_call"
    assert brief["fields"]["commission_rate"]
    assert brief["sources"]["brand"] == "site"
    assert brief["sources"]["budget"] == "user"
    assert brief["criteria"]["creator_tier"]["params"] == {"tier": "micro"}

    # 4. kickoff again → the HTTP layer replays the last reply, no LLM.
    last_assistant = history[-1]["content"]

    async def resume_provider(_source):
        return last_assistant

    adapter = HttpAdapter(port=0, resume_provider=resume_provider)

    async def runner(_event):  # pragma: no cover - resumed kickoff must not run a turn
        raise AssertionError("resumed kickoff started a turn")

    adapter.set_message_handler(runner)
    client = TestClient(TestServer(adapter.build_app()))
    await client.start_server()
    try:
        resp = await client.post(
            "/v1/creator-campaign/chat/stream",
            json={"kickoff": "intake", "campaignId": CAMPAIGN},
            headers={"x-user-id": "u1"},
        )
        events = [json.loads(l) for l in (await resp.text()).splitlines() if l.strip()]
    finally:
        await client.close()
    assert events == [{"type": "reply", "reply": last_assistant, "resumed": True}]
