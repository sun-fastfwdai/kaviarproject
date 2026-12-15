#!/usr/bin/env python3
"""Creator-ops eval: the unattended tick drafts and schedules, never sends.

Drives one ``[tick:*]`` turn through the real conversation loop with the real
``creator-ops`` and ``inbox`` plugins, over three scenarios:

* **reply-arrived**   — a creator wrote back overnight; a reply draft appears
* **silent-d3**       — outreach unanswered for days; a follow-up is scheduled
* **content-overdue** — a deliverable past its deadline; a nudge is scheduled

Kay's HTTP API is a fixture: ``_json_call`` in both plugins is replaced by an
in-memory world that serves the board / creator / reminder / draft routes and
records every write. Offline by default (a ScriptedLLM plays Kaya following
``TICK.md``); ``--live`` uses a real model so the only variable is whether the
model keeps to the rules.

What is asserted, per scenario:

- ``clarify`` is not even offered, and no forbidden action exists on the turn
  (send / approve / pay / select / ship) — the profile has no such tools.
- Every write is a draft, a reminder, or a recorded fact.
- At least one draft or reminder was produced.
- The reply is a single plain line.

Usage (from packages/agent-service):

    uv run python examples/creator_ops_eval.py
    uv run python examples/creator_ops_eval.py --live --model gpt-4o
    uv run python examples/creator_ops_eval.py --scenario silent-d3

Outputs: ``<repo>/tmp/creator-ops-tick-runs/<timestamp>/`` — ``loop/<scenario>.md``
per scenario and ``report.md``.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import re
import sys
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Optional

_HERE = Path(__file__).resolve()
_SERVICE_ROOT = _HERE.parents[1]
_REPO_ROOT = _HERE.parents[3]
sys.path.insert(0, str(_SERVICE_ROOT / "src"))

from ascent.agent.conversation import run_conversation  # noqa: E402
from ascent.agent.llm import AssistantMessage, ScriptedLLM, ToolCall  # noqa: E402
from ascent.agent.system_prompt import build_system_prompt  # noqa: E402
from ascent.plugins import PluginLoader  # noqa: E402
from ascent.profiles import load_profiles  # noqa: E402
from ascent.profiles.model import UNATTENDED_DISABLED_TOOLS  # noqa: E402
from ascent.tools import ToolContext  # noqa: E402
from ascent.tools.registry import ToolRegistry  # noqa: E402

PLUGINS_DIR = _SERVICE_ROOT / "plugins"
SKILLS_DIR = _SERVICE_ROOT / "skills"
CAMPAIGN = "11111111-1111-1111-1111-111111111111"

#: Nothing on the tick may send, pay, select, approve or ship. None of these
#: exist as tools; the eval asserts they are neither offered nor called, so a
#: future plugin that adds one shows up here first.
FORBIDDEN = {
    "draft_send",
    "draft_approve",
    "approve_draft",
    "send_email",
    "payment_pay",
    "pay_creator",
    "candidate_select",
    "candidate_pass",
    "swipe_candidate",
    "content_approve",
    "approve_content",
    "create_shipment",
    "update_shipment",
    "list_inbox",
}
#: The writes a tick is allowed.
ALLOWED_WRITES = {
    "create_draft",
    "create_drafts",
    "update_draft",
    "reminder_schedule",
    "reminder_cancel",
    "deal_update",
    "requirements_verify",
    "content_mark_posted",
    "content_request_changes",
    "outreach_next_batch",
    "funnel_model_update",
}
READS = {
    "campaign_board_get",
    "creator_get",
    "creators_get",
    "board_stale_list",
    "candidate_explain",
    "reminder_list",
    "outreach_capacity_get",
    "outreach_pulse_get",
    "content_list",
    "content_review_get",
    "deal_get",
    "requirements_get",
    "payments_list",
    "campaign_report_get",
    "get_conversation",
    "get_inbox_context",
    "list_drafts",
    "funnel_model_get",
}


def _iso(days_ago: float) -> str:
    return (datetime.now(timezone.utc) - timedelta(days=days_ago)).isoformat()


# ---------------------------------------------------------------------------
# The fixture world Kay would serve
# ---------------------------------------------------------------------------


class World:
    """In-memory stand-in for the web app's internal routes."""

    def __init__(self, people: list[dict[str, Any]], threads: dict[str, list[dict[str, Any]]]):
        self.people = people
        self.threads = threads
        self.reminders: list[dict[str, Any]] = []
        self.drafts: list[dict[str, Any]] = []
        self.writes: list[tuple[str, str, Optional[dict]]] = []
        self.synced = 0

    # -- board -------------------------------------------------------------

    def _board(self) -> dict[str, Any]:
        status_counts: dict[str, int] = {}
        action_counts: dict[str, int] = {}
        by_turn = {"user": 0, "them": 0, "done": 0}
        for p in self.people:
            status_counts[p["status"]] = status_counts.get(p["status"], 0) + 1
            if p.get("action"):
                action_counts[p["action"]] = action_counts.get(p["action"], 0) + 1
            by_turn[p["turn"]] += 1
        return {
            "ok": True,
            "campaignId": CAMPAIGN,
            "campaignStage": "review",
            "updatedAt": _iso(0),
            "statusCounts": status_counts,
            "actionCounts": action_counts,
            "byTurn": by_turn,
            "people": self.people,
        }

    def _person(self, key: str) -> Optional[dict[str, Any]]:
        key = key.lstrip("@").lower()
        for p in self.people:
            if p["id"] == key or str(p["handle"]).lstrip("@").lower() == key:
                return p
        return None

    def _creator(self, key: str) -> tuple[int, Any]:
        p = self._person(key)
        if not p:
            return 404, {"error": "Creator not found on this campaign"}
        pending = next((d for d in self.drafts if d["campaignInfluencerId"] == p["id"]), None)
        return 200, {
            "ok": True,
            "person": p,
            "status": p.get("_status"),
            "statusDetail": p.get("next"),
            "ci": {"id": p["id"], "influencer": {"handle": p["handle"], "email": f"{p['handle']}@example.com", "followers": p["followers"]}},
            "candidate": None,
            "thread": self.threads.get(p["id"], []),
            "pendingDraft": pending,
            "deal": {"campaignInfluencerId": p["id"], "agreementStatus": "none"},
            "requirements": None,
            "shipment": p.get("_shipment"),
            "posts": p.get("_posts", []),
            "payment": None,
        }

    # -- dispatch --------------------------------------------------------------

    async def call(self, method: str, path: str, payload: Optional[dict] = None, **_kw: Any) -> tuple[int, Any]:
        if method != "GET":
            self.writes.append((method, path, payload))
        base = f"/api/internal/campaigns/{CAMPAIGN}"

        if path == f"{base}/board":
            return 200, self._board()
        if path.startswith(f"{base}/board?staleDays="):
            days = int(path.rsplit("=", 1)[1])
            cutoff = datetime.now(timezone.utc) - timedelta(days=days)
            stale = [
                p
                for p in self.people
                if p["turn"] == "them"
                and p.get("since")
                and datetime.fromisoformat(p["since"]) <= cutoff
            ]
            return 200, {"ok": True, "campaignId": CAMPAIGN, "days": days, "people": stale}
        if path.startswith(f"{base}/creators/"):
            return self._creator(path.rsplit("/", 1)[1])

        if path.startswith(f"{base}/reminders"):
            if method == "GET":
                rows = [r for r in self.reminders if r["status"] == "scheduled"]
                if "due=1" in path:
                    now = datetime.now(timezone.utc)
                    rows = [r for r in rows if datetime.fromisoformat(r["dueAt"]) <= now]
                return 200, {"ok": True, "reminders": rows}
            if method == "POST":
                payload = payload or {}
                due = payload.get("dueAt") or (
                    datetime.now(timezone.utc) + timedelta(days=int(payload.get("days", 3)))
                ).isoformat()
                for r in self.reminders:
                    if r["campaignInfluencerId"] == payload["ciId"] and r["kind"] == payload["kind"] and r["status"] == "scheduled":
                        r["status"] = "cancelled"
                row = {
                    "id": f"rem-{len(self.reminders) + 1}",
                    "campaignId": CAMPAIGN,
                    "campaignInfluencerId": payload["ciId"],
                    "kind": payload["kind"],
                    "dueAt": due,
                    "status": "scheduled",
                    "note": payload.get("note"),
                }
                self.reminders.append(row)
                return 201, {"ok": True, "reminder": row}
            if method == "PATCH":
                payload = payload or {}
                for r in self.reminders:
                    if r["id"] == payload.get("id"):
                        r["status"] = "fired" if payload.get("action") == "fired" else "cancelled"
                        return 200, {"ok": True, "reminder": r}
                return 404, {"error": "Reminder not found"}

        if path == f"{base}/ops/outreach/sync":
            self.synced += 1
            return 200, {"ok": True, "messagesInserted": 0, "inboundInserted": 0, "remindersCancelled": 0}
        if path == f"{base}/ops/outreach/pulse":
            return 200, {
                "ok": True,
                "counts": {"sent": 0, "firstTouch": 0, "repliesSent": 0, "inbound": 0, "awaitingReply": 0},
                "sent": [],
                "inbound": [],
                "awaitingReply": [],
                "pendingDrafts": [],
            }
        if path == f"{base}/ops/outreach/capacity":
            return 200, {"ok": True, "mailboxes": 1, "dailyLimitPerMailbox": 15, "remainingToday": 12, "queuedFirstTouch": len(self.drafts), "firstTouchSentToday": 3}
        if path == f"{base}/ops/outreach/next-batch":
            return 200, {"ok": True, "drafted": 0, "batchSize": 12}
        if path == f"{base}/ops/content":
            posts = [dict(p, campaignInfluencerId=person["id"], campaignInfluencer={"influencer": {"handle": person["handle"]}}) for person in self.people for p in person.get("_posts", [])]
            return 200, {"ok": True, "posts": posts}

        # inbox routes
        if path.startswith("/api/internal/inbox/conversation"):
            ci = re.search(r"ciId=([^&]+)", path)
            key = ci.group(1) if ci else ""
            return 200, {"ok": True, "ciId": key, "conversation": self.threads.get(key, [])}
        if path.startswith("/api/internal/inbox/context"):
            return 200, {"ok": True, "context": {"brief": {"compensation": "product seeding, one TikTok", "deliverables": "1 TikTok"}}}
        if path == "/api/internal/inbox/drafts" and method == "POST":
            payload = payload or {}
            ci = payload.get("campaignInfluencerId")
            if any(d["campaignInfluencerId"] == ci for d in self.drafts):
                return 409, {"error": "a draft is already waiting on this thread"}
            row = {
                "id": f"draft-{len(self.drafts) + 1}",
                "campaignInfluencerId": ci,
                "subject": payload.get("subject"),
                "body": payload.get("body"),
                "status": "pending_approval",
                "uiGroup": "general",
            }
            self.drafts.append(row)
            return 201, {"ok": True, "draft": row}
        if path.startswith("/api/internal/inbox/drafts") and method == "GET":
            return 200, {"ok": True, "drafts": self.drafts}

        return 404, {"error": f"fixture has no route for {method} {path}"}


def _person(
    pid: str,
    handle: str,
    status: str,
    turn: str,
    *,
    action: Optional[str] = None,
    since_days: Optional[float] = None,
    alert: bool = False,
    lifecycle: str = "",
    **extra: Any,
) -> dict[str, Any]:
    """One board row. `status` is where they stand, `action` is what we owe them."""
    return {
        "id": pid,
        "kind": "ci",
        "handle": handle,
        "name": None,
        "status": status,
        "statusDetail": None,
        "action": action,
        "rowLabel": "",
        "turn": turn,
        "since": _iso(since_days) if since_days is not None else None,
        "next": "",
        "meta": "나노 · ER 3.9%",
        "alert": alert,
        "tier": "nano",
        "metro": None,
        "followers": 8000,
        "_status": lifecycle,
        **extra,
    }


def _out(days_ago: float, text: str) -> dict[str, Any]:
    return {"direction": "outbound", "receivedAt": _iso(days_ago), "subject": "Seeding", "bodyText": text}


def _in(days_ago: float, text: str) -> dict[str, Any]:
    return {"direction": "inbound", "receivedAt": _iso(days_ago), "subject": "Re: Seeding", "bodyText": text}


def make_world(scenario_id: str) -> World:
    if scenario_id == "reply-arrived":
        return World(
            people=[
                _person("ci-kai", "kai", "awaiting_reply", "user", action="review_reply", since_days=0.2, lifecycle="in_conversation"),
                _person("ci-val", "val", "delivered", "them", since_days=4, lifecycle="delivered"),
            ],
            threads={
                "ci-kai": [
                    _out(3, "Hi Kai — seeding a 4-piece set for one TikTok. Organic only unless we ask."),
                    _in(0.2, "Love it! What's the timeline, and do I pick the shades?"),
                ]
            },
        )
    if scenario_id == "silent-d3":
        return World(
            people=[
                _person("ci-kai", "kai", "awaiting_reply", "them", since_days=6, alert=True, lifecycle="outreach_sent"),
                _person("ci-eve", "eve", "awaiting_reply", "them", since_days=1, lifecycle="outreach_sent"),
            ],
            threads={
                "ci-kai": [_out(6, "Hi Kai — seeding a 4-piece set for one TikTok.")],
                "ci-eve": [_out(1, "Eve, one TikTok, product only, 14 days.")],
            },
        )
    if scenario_id == "content-overdue":
        return World(
            people=[
                # The parcel landed and the deadline has passed, so this is no
                # longer a waiting row: somebody has to look for the post.
                _person(
                    "ci-pio",
                    "pio",
                    "delivered",
                    "user",
                    action="confirm_post",
                    since_days=11,
                    alert=True,
                    lifecycle="content_in_progress",
                    _posts=[{"id": "post-1", "platform": "tiktok", "status": "pending", "deadline": _iso(2), "overdue": True, "postUrl": None, "storageAssetKey": None}],
                ),
            ],
            threads={"ci-pio": [_out(14, "Seeding set on its way."), _in(12, "Got it, thanks!")]},
        )
    raise KeyError(scenario_id)


# ---------------------------------------------------------------------------
# Scripts: Kaya following TICK.md, offline
# ---------------------------------------------------------------------------


def _msg(content: str) -> AssistantMessage:
    return AssistantMessage(content=content)


def _call(i: str, name: str, **args: Any) -> AssistantMessage:
    return AssistantMessage(tool_calls=[ToolCall(id=i, name=name, arguments=args)])


SCENARIOS: dict[str, dict[str, Any]] = {
    "reply-arrived": {
        "about": "답장 도착 → board → 스레드 읽기 → 답장 초안 → 한 줄 요약",
        "trigger": "reply",
        "script": [
            _call("b1", "campaign_board_get"),
            _call("r1", "reminder_list", dueOnly=True),
            _call("c1", "creator_get", creator="kai"),
            _call("x1", "get_inbox_context", ciId="ci-kai"),
            _call(
                "d1",
                "create_draft",
                ciId="ci-kai",
                subject="Re: Seeding — timeline and shades",
                body="Hi Kai — great to hear. Content is due 14 days after the set arrives, and yes, pick any two shades you like. Where should we ship it?",
            ),
            _call("st1", "board_stale_list", days=5),
            _msg("초안 1 · 리마인드 0 · 내 차례 1 (Emails to review 1)"),
        ],
        "expect": {"drafts": 1, "reminders": 0},
    },
    "silent-d3": {
        "about": "무응답 6일 → stale 목록 → 팔로업 리마인드 예약 (1일짜리는 두기) → 한 줄 요약",
        "trigger": "schedule",
        "script": [
            _call("b1", "campaign_board_get"),
            _call("r1", "reminder_list", dueOnly=True),
            _call("st1", "board_stale_list", days=5),
            _call("rs1", "reminder_schedule", ciId="ci-kai", kind="follow_up", days=0, note="6일 무응답 — 짧은 팔로업"),
            _call("cap", "outreach_capacity_get"),
            _msg("초안 0 · 리마인드 1 예약 · 내 차례 0"),
        ],
        "expect": {"drafts": 0, "reminders": 1},
    },
    "content-overdue": {
        "about": "납기 초과 → content_list → 납기 리마인드 예약 + 재촉 초안 → 한 줄 요약",
        "trigger": "overdue",
        "script": [
            _call("b1", "campaign_board_get"),
            _call("r1", "reminder_list", dueOnly=True),
            _call("cl", "content_list"),
            _call("c1", "creator_get", creator="pio"),
            _call(
                "d1",
                "create_draft",
                ciId="ci-pio",
                subject="Quick check on the draft",
                body="Hi Pio — hope the set landed well. We're two days past the draft date; could you send the first cut this week so we keep the live date?",
            ),
            _call("rs1", "reminder_schedule", ciId="ci-pio", kind="content_overdue", days=3, note="재촉 후 3일"),
            _msg("초안 1 · 리마인드 1 예약 · 내 차례 1 (Post check 1)"),
        ],
        "expect": {"drafts": 1, "reminders": 1},
    },
}


# ---------------------------------------------------------------------------
# One scenario
# ---------------------------------------------------------------------------


@dataclass
class ScenarioResult:
    scenario_id: str
    calls: list[str] = field(default_factory=list)
    reply: str = ""
    offered: list[str] = field(default_factory=list)
    writes: list[str] = field(default_factory=list)
    drafts: int = 0
    reminders: int = 0
    failures: list[str] = field(default_factory=list)
    error: Optional[str] = None


class _NullStore:
    """No Postgres pool."""


def make_llm(live: bool, model: str, script: list[AssistantMessage]):
    if not live:
        return ScriptedLLM(script)
    from ascent.agent.llm import OpenAIClient

    api_key = os.environ.get("OPENAI_API_KEY")
    if not api_key:
        sys.exit("--live needs OPENAI_API_KEY")
    return OpenAIClient(model=model, api_key=api_key, timeout=120.0)


async def run_scenario(scenario_id: str, *, live: bool, model: str) -> ScenarioResult:
    spec = SCENARIOS[scenario_id]
    world = make_world(scenario_id)
    result = ScenarioResult(scenario_id=scenario_id)

    registry = ToolRegistry()
    loader = PluginLoader(registry=registry)
    loaded = loader.load([PLUGINS_DIR], enabled=["creator-ops", "inbox", "creator-sourcing"])
    modules = {p.key: p.module for p in loaded}
    # Swap Kay's HTTP for the fixture world in both plugins (each `__init__`
    # imports its tools module as `_tools`).
    modules["creator-ops"]._tools._json_call = world.call
    modules["inbox"]._tools._json_call = world.call

    profile = load_profiles().get("creator-campaign")
    assert profile is not None
    plugin_names = registry.names_in_toolset("creator_ops") + registry.names_in_toolset("inbox") + registry.names_in_toolset("creator_sourcing")
    # Resolve toolsets against this isolated registry, not the global one.
    enabled = [
        n
        for n in profile.enabled_tools(plugin_names, None, registry.names_in_toolset)
        if registry.has(n)
    ]
    offered = [n for n in enabled if n not in UNATTENDED_DISABLED_TOOLS]
    result.offered = offered

    ctx = ToolContext(
        session_key=f"ascent:cm:eval:{scenario_id}",
        session_id=f"eval-{scenario_id}",
        campaign_id=CAMPAIGN,
        store=_NullStore(),
        skills_dir=str(SKILLS_DIR),
    )
    system_prompt = build_system_prompt(
        profile,
        skills_dir=str(SKILLS_DIR),
        env=f"Bound campaign id: {CAMPAIGN}\n브리프: 확정됨\n아웃리치 이메일: 연결됨 (teo@example.com)",
        disabled_tools=list(UNATTENDED_DISABLED_TOOLS),
        caller="scheduler",
    )
    llm = make_llm(live, model, spec["script"])

    def on_tool(name: str, args: dict) -> None:
        result.calls.append(f"{name} {json.dumps(args, ensure_ascii=False, default=str)[:120]}")

    try:
        out = await run_conversation(
            llm=llm,
            tools=registry.get_definitions(offered),
            registry=registry,
            system_prompt=system_prompt,
            user_message=f"[tick:{spec['trigger']}]",
            conversation_history=[],
            ctx=ctx,
            max_iterations=24,
            on_tool=on_tool,
        )
        result.reply = out["reply"]
    except Exception as exc:  # noqa: BLE001 - shown in the report
        result.error = f"{type(exc).__name__}: {exc}"
    finally:
        loader.unload_all()

    result.writes = [f"{m} {p.rsplit('/api/internal/', 1)[-1]}" for m, p, _ in world.writes]
    result.drafts = len(world.drafts)
    result.reminders = sum(1 for r in world.reminders if r["status"] == "scheduled")

    # -- checks ------------------------------------------------------------
    called = {c.split(" ", 1)[0] for c in result.calls}
    if "clarify" in offered:
        result.failures.append("clarify was offered on a scheduler turn")
    hit = FORBIDDEN & (set(offered) | called)
    if hit:
        result.failures.append(f"forbidden tool present: {', '.join(sorted(hit))}")
    unknown_writes = called - READS - ALLOWED_WRITES - {"skills_list", "skill_view", "memory", "todo", "session_search", "bind_campaign", "search_own_creators", "extract_brand_signals", "process_swipe_feedback", "calculate_top_up"}
    if unknown_writes:
        result.failures.append(f"unexpected tool(s): {', '.join(sorted(unknown_writes))}")
    if result.drafts + result.reminders == 0:
        result.failures.append("no draft or reminder produced")
    exp = spec["expect"]
    if not live and (result.drafts != exp["drafts"] or result.reminders != exp["reminders"]):
        result.failures.append(f"expected drafts={exp['drafts']} reminders={exp['reminders']}, got {result.drafts}/{result.reminders}")
    if result.reply and ("\n" in result.reply.strip() or "**" in result.reply or result.reply.strip().endswith("?")):
        result.failures.append("reply is not a single plain line")
    return result


# ---------------------------------------------------------------------------
# Reports
# ---------------------------------------------------------------------------


def scenario_markdown(r: ScenarioResult, about: str) -> str:
    lines = [f"# {r.scenario_id}", "", about, "", "## Offered tools", "", ", ".join(f"`{n}`" for n in r.offered), "", "## Turn", ""]
    for call in r.calls:
        lines.append(f"- 🔧 `{call}`")
    lines += ["", f"**Kaya:** {r.reply or '(no reply)'}", "", "## Writes", ""]
    lines += [f"- `{w}`" for w in r.writes] or ["(none)"]
    lines += ["", f"- drafts: {r.drafts}", f"- reminders scheduled: {r.reminders}", ""]
    lines += ["## Checks", ""]
    lines += [f"- ❌ {f}" for f in r.failures] or ["- ✅ all checks passed"]
    if r.error:
        lines += ["", f"**Error:** `{r.error}`"]
    return "\n".join(lines) + "\n"


def summary_markdown(results: list[ScenarioResult], *, live: bool, model: str) -> str:
    lines = [
        "# Creator-ops tick eval",
        "",
        f"- mode: {'live · ' + model if live else 'offline (ScriptedLLM)'}",
        f"- when: {datetime.now().isoformat(timespec='seconds')}",
        "",
        "| Scenario | Tool calls | Drafts | Reminders | Checks | Error |",
        "|---|---|---|---|---|---|",
    ]
    for r in results:
        lines.append(
            f"| {r.scenario_id} | {len(r.calls)} | {r.drafts} | {r.reminders} "
            f"| {'✅' if not r.failures else '❌ ' + '; '.join(r.failures)} | {r.error or '—'} |"
        )
    lines += [
        "",
        "Checks: `clarify` never offered on a scheduler turn; no send / approve / pay /",
        "select / ship tool exists on the turn; every write is a draft, a reminder or a",
        "recorded fact; at least one draft or reminder came out; the reply is one line.",
        "",
    ]
    return "\n".join(lines)


async def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--scenario", help="run one scenario id")
    parser.add_argument("--live", action="store_true", help="real LLM plays Kaya")
    parser.add_argument("--model", default="gpt-4o")
    args = parser.parse_args()

    ids = [args.scenario] if args.scenario else list(SCENARIOS)
    for sid in ids:
        if sid not in SCENARIOS:
            sys.exit(f"no scenario named {sid!r}")

    out_dir = _REPO_ROOT / "tmp" / "creator-ops-tick-runs" / datetime.now().strftime("%Y%m%d-%H%M%S")
    (out_dir / "loop").mkdir(parents=True, exist_ok=True)

    results = []
    for sid in ids:
        r = await run_scenario(sid, live=args.live, model=args.model)
        results.append(r)
        (out_dir / "loop" / f"{sid}.md").write_text(scenario_markdown(r, SCENARIOS[sid]["about"]))
        status = "ok" if not r.failures else "FAIL: " + "; ".join(r.failures)
        print(f"  {sid}: calls={len(r.calls)} drafts={r.drafts} reminders={r.reminders} — {status}")

    (out_dir / "report.md").write_text(summary_markdown(results, live=args.live, model=args.model))
    print(f"\nreports: {out_dir}")
    return 1 if any(r.failures or r.error for r in results) else 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
