#!/usr/bin/env python3
"""Creator-sourcing eval: combos → swipe → improve → lookalike batches → top-up.

Drives the real CM conversation loop with the real creator-sourcing plugin.
Between turns a *fake swipe script* plays the user in the web UI: pending
candidates tagged beauty/review get liked, the rest passed — in the seed deck
that builds the lookalike seed pool, in the final candidate table it is the
selection that counts toward the target. So the feedback loop and expansion
run exactly as they would in production, deterministically.

Scenarios:

* **full-loop** — URL+budget cold start → swipe round → improved filter →
  lookalike batches of 20 until enough candidates are selected
* **dead-link** — brand site fetch fails; sourcing proceeds from user text
* **model-update** — user changes the funnel model; target is recomputed

Offline by default (ScriptedLLM + mock IC client, $0). With ``--live`` the CM
is a real model (default gpt-4o, needs ``OPENAI_API_KEY``); IC stays mocked so
the only live variable is the model's tool use.

Usage (from packages/agent-service):

    .venv/bin/python examples/creator_sourcing_eval.py
    .venv/bin/python examples/creator_sourcing_eval.py --live --model gpt-4o
    .venv/bin/python examples/creator_sourcing_eval.py --scenario full-loop

Outputs: ``<repo>/tmp/creator-sourcing-runs/<timestamp>/`` —
``loop/<scenario>.md``, ``tools/<tool>.md``, ``report.md`` (check matrix).
"""

from __future__ import annotations

import argparse
import asyncio
import json
import math
import os
import sys
from dataclasses import dataclass, field
from datetime import datetime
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
from ascent.tools import ToolContext  # noqa: E402
from ascent.tools.registry import ToolRegistry  # noqa: E402

PLUGINS_DIR = _SERVICE_ROOT / "plugins"
SKILLS_DIR = _SERVICE_ROOT / "skills"

PLUGIN_TOOLS = [
    "extract_brand_signals",
    "generate_creator_filter",
    "search_creators",
    "process_swipe_feedback",
    "generate_lookalikes",
    "enrich_creator_emails",
    "calculate_top_up",
    "funnel_model_get",
    "funnel_model_update",
]
TURN_TOOLS = PLUGIN_TOOLS + ["skills_list", "skill_view"]

CAMPAIGN = "eval-sourcing"
LIKE_TAGS = {"beauty", "review", "skincare"}

PAGE = {
    "url": "https://glowlab.example.com",
    "text": "GlowLab vitamin serum. Clean beauty for 20-30s. Minimal, honest reviews.",
    "hints": {
        "title": "GlowLab — Vitamin Serum",
        "description": "Clean vitamin serum",
        "site_name": "GlowLab",
        "brand_guess": "GlowLab",
    },
}

SIGNALS = {
    "product": "비타민 세럼",
    "category": "beauty skincare",
    "audience": "클린뷰티 20-30대",
    "priceBand": "mid",
    "tone": "클린 · 미니멀",
    "contentTypes": ["reels", "리뷰"],
    "assumptions": ["가격대는 카피에서 추정"],
}

#: The finalized creator-campaign brief sourcing maps from. Three axes
#: (bio × content × hashtags) so the eval exercises real combinations.
BRIEF_CRITERIA = {
    "market": {"countries": ["South Korea"]},
    "language": {"languages": ["ko"]},
    "creator_tier": {"tier": "nano"},
    "account_type": {"type": "creator", "exclude_private": True},
    "creator_profile": {"text": "beauty creators in their 20s-30s posting honest skincare routines"},
    "topics": {"hashtags": ["클린뷰티", "스킨케어"]},
    "content_keywords": {"keywords": ["리뷰", "루틴"]},
    "bio_keywords": {"keywords": ["뷰티", "스킨케어"]},
}

BRIEF = {
    "campaign_id": CAMPAIGN,
    "version": 1,
    "status": "final",
    "finalized_version": 1,
    "fields": {
        "brand": "GlowLab",
        "product": "비타민 세럼",
        "budget": "$500",
        "platforms": ["instagram"],
        "deliverables": "릴스 1 + 스토리 1",
        "timeline": "2026-11",
    },
    "criteria": {
        k: {"params": v, "display": str(v), "source": "user"} for k, v in BRIEF_CRITERIA.items()
    },
}


def _msg(content: str) -> AssistantMessage:
    return AssistantMessage(content=content)


def _call(i: str, name: str, **args: Any) -> AssistantMessage:
    return AssistantMessage(tool_calls=[ToolCall(id=i, name=name, arguments=args)])


_EXPANSION = lambda n: [  # noqa: E731 - one lookalike round of tool calls
    _call(f"l{n}", "generate_lookalikes"),
    _call(f"t{n}", "calculate_top_up"),
]

SCENARIOS: dict[str, dict[str, Any]] = {
    "full-loop": {
        "about": "URL+예산 콜드 스타트 → swipe → 필터 개선 → lookalike 20명씩 → 최종 선택 → done",
        "turns": [
            "https://glowlab.example.com 예산 $500로 크리에이터 소싱 시작해줘. 질문 말고 바로 보여줘.",
            "swipe 다 했어. 반영해서 더 보여줘.",
            "좋아, 이제 비슷한 크리에이터로 최종 후보 채워줘.",
            "20명 더 보여줘.",
            "20명 더.",
        ],
        # after every turn the fake user works whichever deck is pending —
        # the seed deck on turns 1-2, the final candidate table after that
        "swipe_after_turn": {1: True, 2: True, 3: True, 4: True, 5: True},
        "script": [
            _call("x1", "extract_brand_signals", url="https://glowlab.example.com"),
            _call("f1", "generate_creator_filter", budget_usd=500),
            _call("s1", "search_creators", limit=40),
            _msg("키워드 조합별로 찾았어요. 나노 티어(예산 근거)로 잡았고 가격대는 추정입니다. swipe해 주세요!"),
            _call("p1", "process_swipe_feedback"),
            _call("f2", "generate_creator_filter"),
            _call("s2", "search_creators", limit=40),
            _msg("like 패턴(뷰티·리뷰) 반영해 조합을 다시 짜고 한 배치 더 찾았어요. swipe해 주세요!"),
            _call("p2", "process_swipe_feedback"),
            *_EXPANSION(1),
            _msg("최종 후보 20명을 표에 추가했어요. 원하는 사람을 골라주세요."),
            *_EXPANSION(2),
            _msg("20명 더 추가했어요."),
            *_EXPANSION(3),
            _msg("소싱을 마쳤어요. 선택한 인원이 목표에 도달했습니다."),
        ],
    },
    "dead-link": {
        "about": "죽은 링크 → fetch_failed → 유저 텍스트만으로 가정 세우고 바로 검색",
        "turns": [
            "https://dead-site.example.invalid 비건 스킨케어 브랜드야. 예산 $300로 소싱 시작해줘.",
        ],
        "swipe_after_turn": {},
        "script": [
            _call("x1", "extract_brand_signals", url="https://dead-site.example.invalid"),
            _call("f1", "generate_creator_filter", budget_usd=300),
            _call("s1", "search_creators", limit=10),
            _msg("사이트는 읽지 못해서 말씀하신 내용(비건 스킨케어)만으로 가정을 세웠어요. 10명 swipe해 주세요."),
        ],
    },
    "model-update": {
        "about": "퍼널 모델 질문 → 수치 변경 → target 재계산",
        "turns": [
            "https://glowlab.example.com 예산 $500로 소싱 시작해줘.",
            "nano 협업률은 어떻게 보고 있어?",
            "20%로 바꿔줘.",
        ],
        "swipe_after_turn": {},
        "script": [
            _call("x1", "extract_brand_signals", url="https://glowlab.example.com"),
            _call("f1", "generate_creator_filter", budget_usd=500),
            _call("s1", "search_creators", limit=10),
            _msg("10명 찾았어요. swipe해 주세요!"),
            _call("m1", "funnel_model_get"),
            _msg("nano는 연락 대비 협업 10%로 보고 있어요 (기본 모델)."),
            _call("m2", "funnel_model_update", tier="nano", rates={"collabRate": 0.2}, note="유저 지시: 20%로 상향"),
            _msg("20%로 올렸어요. 목표 연락 가능 인원이 절반으로 줄었습니다."),
        ],
    },
}


# ---------------------------------------------------------------------------
# Environment
# ---------------------------------------------------------------------------


class Env:
    """Isolated registry + in-memory sourcing store per scenario."""

    def __init__(self, scenario_id: str):
        self.registry = ToolRegistry()
        self.loader = PluginLoader(registry=self.registry)
        loaded = self.loader.load([PLUGINS_DIR], enabled=["creator-sourcing"])
        assert [p.key for p in loaded] == ["creator-sourcing"], "creator-sourcing failed to load"
        self.plugin = loaded[0].module
        self.plugin.store_mod.MemorySourcingStore.reset()
        self.plugin.client_override = self.plugin.ic_mod.MockSourcingClient()

        async def extract_stub(page):
            return dict(SIGNALS)

        self.plugin.extractor_override = extract_stub
        # creator-campaign is not loaded here, so hand sourcing a final brief
        # directly — the same one the CM would have created.
        self.plugin.brief_override = json.loads(json.dumps(BRIEF))
        signals_mod = self.plugin.signals_mod
        real_fetch = getattr(signals_mod, "_eval_orig_fetch", signals_mod.fetch_page)
        signals_mod._eval_orig_fetch = real_fetch

        def fixture_fetch(url: str, opener: Any = None):
            if "dead-site" in url:
                raise signals_mod.fetch_failed_type()("connection refused (fixture)")
            return dict(PAGE, url=url)

        signals_mod.fetch_page = fixture_fetch

        from ascent.tools import skills_tool

        for name, schema, handler, emoji in (
            ("skills_list", skills_tool.SKILLS_LIST_SCHEMA, skills_tool._handle_list, "📚"),
            ("skill_view", skills_tool.SKILL_VIEW_SCHEMA, skills_tool._handle_view, "📖"),
        ):
            self.registry.register(name=name, toolset="skills", schema=schema, handler=handler, emoji=emoji)

        self.ctx = ToolContext(
            session_key=f"ascent:cm:eval:{scenario_id}",
            session_id=f"eval-{scenario_id}",
            campaign_id=CAMPAIGN,
            store=_NullStore(),  # no pool → in-memory sourcing store
            skills_dir=str(SKILLS_DIR),
        )

    @property
    def store(self):
        return self.plugin.store_mod.MemorySourcingStore()

    async def swipe_pending(self) -> tuple[int, int]:
        """The fake user: like beauty/review creators, pass everything else.

        Applies to both decks — a like in the seed lane is a lookalike seed, a
        like in the outreach lane is a final selection.
        """
        likes = passes = 0
        for row in await self.store.fetch_candidates(CAMPAIGN, swipe="pending"):
            if row["status"] == "duplicate":
                continue
            decision = "liked" if LIKE_TAGS & set(row["tags"]) else "passed"
            await self.store.set_swipe(CAMPAIGN, row["platform"], row["handle"], decision)
            likes += decision == "liked"
            passes += decision == "passed"
        return likes, passes

    def close(self) -> None:
        self.plugin.client_override = None
        self.plugin.extractor_override = None
        self.plugin.brief_override = None
        self.loader.unload_all()


class _NullStore:
    """No .pool attribute — the plugin picks its in-memory store."""


def make_llm(live: bool, model: str, script: list[AssistantMessage]):
    if not live:
        return ScriptedLLM(list(script))
    api_key = os.getenv("OPENAI_API_KEY")
    if not api_key:
        sys.exit("--live needs OPENAI_API_KEY")
    from ascent.agent.llm import OpenAIClient

    return OpenAIClient(model=model, api_key=api_key, timeout=90.0)


# ---------------------------------------------------------------------------
# Run one scenario
# ---------------------------------------------------------------------------


@dataclass
class TurnLog:
    message: str
    reply: str = ""
    tools: list[str] = field(default_factory=list)
    swiped: Optional[tuple[int, int]] = None
    pool: Optional[dict] = None
    error: Optional[str] = None


@dataclass
class ScenarioResult:
    scenario_id: str
    turns: list[TurnLog] = field(default_factory=list)
    session: Optional[dict] = None
    candidates: list[dict] = field(default_factory=list)
    model: Optional[dict] = None
    error: Optional[str] = None
    checks: dict[str, str] = field(default_factory=dict)


async def _pool_snapshot(env: Env) -> Optional[dict]:
    session = await env.store.load_session(CAMPAIGN)
    if session is None:
        return None
    rows = await env.store.fetch_candidates(CAMPAIGN)
    return env.plugin.store_mod.pool_status(rows, int(session.get("targetCandidates") or 0))


async def run_scenario(scenario_id: str, *, live: bool, model: str) -> ScenarioResult:
    spec = SCENARIOS[scenario_id]
    env = Env(scenario_id)
    result = ScenarioResult(scenario_id=scenario_id)
    llm = make_llm(live, model, spec["script"])
    system_prompt = build_system_prompt(str(SKILLS_DIR), campaign_id=CAMPAIGN)
    history: list[dict] = []
    try:
        for turn_no, message in enumerate(spec["turns"], start=1):
            log = TurnLog(message=message)
            result.turns.append(log)

            def on_tool(name: str, args: dict) -> None:
                preview = json.dumps(args, ensure_ascii=False, default=str)
                log.tools.append(f"{name} {preview[:120]}")

            try:
                out = await run_conversation(
                    llm=llm,
                    tools=env.registry.get_definitions(TURN_TOOLS),
                    registry=env.registry,
                    system_prompt=system_prompt,
                    user_message=message,
                    conversation_history=list(history),
                    ctx=env.ctx,
                    max_iterations=12,
                    on_tool=on_tool,
                )
            except Exception as exc:  # noqa: BLE001 - shown in the report
                log.error = f"{type(exc).__name__}: {exc}"
                result.error = log.error
                break
            log.reply = out["reply"]
            history.append({"role": "user", "content": message})
            history.append({"role": "assistant", "content": out["reply"]})
            log.pool = await _pool_snapshot(env)
            if spec["swipe_after_turn"].get(turn_no):
                log.swiped = await env.swipe_pending()
        result.session = await env.store.load_session(CAMPAIGN)
        result.candidates = await env.store.fetch_candidates(CAMPAIGN)
        result.model = await env.store.get_rate_model()
        result.checks = run_checks(env.plugin, result)
    finally:
        env.close()
    return result


# ---------------------------------------------------------------------------
# Check matrix (plan §8): filter-valid · seen-invariant · rate-learning ·
# top-up-math · done-transition
# ---------------------------------------------------------------------------


def run_checks(plugin, r: ScenarioResult) -> dict[str, str]:
    checks: dict[str, str] = {}
    session = r.session or {}

    history = session.get("filterHistory") or []
    combos = sum(len(fv.get("combos") or []) for fv in history)
    try:
        for fv in history:
            for combo in fv.get("combos") or []:
                for platform, filters in combo["filters"].items():
                    plugin.filters_mod.validate_filters(platform, filters)
        checks["filter-valid"] = (
            f"pass ({len(history)} versions, {combos} combos)" if history else "n/a"
        )
    except plugin.filters_mod.FilterInvalid as exc:
        checks["filter-valid"] = f"FAIL: {exc}"

    keys = [(c["platform"], c["canonical_handle"]) for c in r.candidates]
    checks["seen-invariant"] = (
        f"pass ({len(keys)} unique)" if len(keys) == len(set(keys)) else "FAIL: duplicate canonical handle"
    )

    observed = session.get("observed") or {}
    if observed.get("emailRate") is not None or observed.get("uniqueRate") is not None:
        checks["rate-learning"] = (
            f"pass (unique={observed.get('uniqueRate')}, email={observed.get('emailRate')})"
        )
    else:
        checks["rate-learning"] = "n/a (no expansion round)"

    target = session.get("targetCandidates")
    if target and session.get("partnersNeeded") and session.get("tier"):
        model_tiers = (r.model or {}).get("tiers", {})
        collab = model_tiers.get(session["tier"], {}).get("collabRate")
        expected = math.ceil(session["partnersNeeded"] / collab) if collab else None
        checks["top-up-math"] = (
            f"pass (target {target} = ceil({session['partnersNeeded']}/{collab}))"
            if expected == target
            else f"FAIL: target {target} != ceil({session.get('partnersNeeded')}/{collab})={expected}"
        )
    else:
        checks["top-up-math"] = "n/a"

    if target:
        selected = sum(
            1
            for c in r.candidates
            if c.get("lane") == plugin.store_mod.LANE_OUTREACH
            and c["status"] != "duplicate"
            and c["swipe"] == "liked"
        )
        done = session.get("status") == "done"
        if selected >= target:
            checks["done-transition"] = "pass (done)" if done else "FAIL: target met but status != done"
        else:
            checks["done-transition"] = (
                f"in progress ({selected}/{target})" if not done else "FAIL: done before target"
            )
    else:
        checks["done-transition"] = "n/a"

    return checks


# ---------------------------------------------------------------------------
# Tool fixtures (tools/*.md): one progressive sequence, every tool documented
# ---------------------------------------------------------------------------


TOOL_SEQUENCE: list[tuple[str, dict]] = [
    ("funnel_model_get", {}),
    ("search_creators", {}),  # gate: no_filter_yet
    ("extract_brand_signals", {"url": "https://dead-site.example.invalid"}),  # fetch_failed
    ("extract_brand_signals", {"url": "https://glowlab.example.com"}),
    ("generate_creator_filter", {}),  # gate: budget_required
    ("generate_creator_filter", {"budget_usd": 500}),
    ("search_creators", {"limit": 40}),
    ("generate_lookalikes", {}),  # gate: seed_pool_too_small
    ("process_swipe_feedback", {}),  # nothing to process yet
    ("enrich_creator_emails", {"limit": 5}),
    ("calculate_top_up", {}),
    ("funnel_model_update", {"tier": "nano", "rates": {"collabRate": 0.2}, "note": "eval fixture"}),
]


async def run_tool_fixtures(out_dir: Path) -> None:
    env = Env("tools")
    tools_dir = out_dir / "tools"
    tools_dir.mkdir(parents=True, exist_ok=True)
    sections: dict[str, list[str]] = {}
    try:
        for tool, args in TOOL_SEQUENCE:
            raw = await env.registry.dispatch(tool, args, env.ctx)
            try:
                shown = json.dumps(json.loads(raw), ensure_ascii=False, indent=2)
            except json.JSONDecodeError:
                shown = raw
            sections.setdefault(tool, [f"# `{tool}`", ""]).extend(
                [
                    "## Call",
                    "",
                    "```json",
                    json.dumps(args, ensure_ascii=False, indent=2),
                    "```",
                    "",
                    "## Result",
                    "",
                    "```json",
                    shown[:4000],
                    "```",
                    "",
                ]
            )
        for tool, lines in sections.items():
            (tools_dir / f"{tool}.md").write_text("\n".join(lines))
    finally:
        env.close()


# ---------------------------------------------------------------------------
# Reports
# ---------------------------------------------------------------------------


def scenario_markdown(r: ScenarioResult, about: str) -> str:
    lines = [f"# {r.scenario_id}", "", about, ""]
    for i, t in enumerate(r.turns):
        lines += [f"## Turn {i + 1}", "", f"> {t.message}", ""]
        for call in t.tools:
            lines.append(f"- 🔧 `{call}`")
        if t.tools:
            lines.append("")
        if t.error:
            lines += [f"**Turn error:** `{t.error}`", ""]
        else:
            lines += [f"**CM:** {t.reply}", ""]
        if t.pool:
            lines += [
                f"- pool: 시드 좋아요 {t.pool['liked']} · pending {t.pool['pending']} · "
                f"seen {t.pool['seen']} · 최종 후보 {t.pool['candidates']} · "
                f"선택 {t.pool['selected']} / 목표 {t.pool['targetCandidates']}",
            ]
        if t.swiped:
            lines.append(f"- 🖐 fake swipes: liked {t.swiped[0]} · passed {t.swiped[1]}")
        lines.append("")

    session = r.session or {}
    lines += ["## Session", ""]
    if not session:
        lines += ["(no session written)", ""]
    else:
        lines += [
            f"- status: {session.get('status')}",
            f"- tier: {session.get('tier')} · partnersNeeded: {session.get('partnersNeeded')} · "
            f"targetCandidates: {session.get('targetCandidates')}",
            f"- filter versions: {len(session.get('filterHistory') or [])} "
            f"(likeRate: {[fv.get('likeRate') for fv in session.get('filterHistory') or []]})",
            f"- combos: {[[c['label'] for c in (fv.get('combos') or [])] for fv in session.get('filterHistory') or []]}",
            f"- lookalike rounds: {session.get('lookalikeRounds')}",
            f"- observed: {session.get('observed')}",
            f"- creditsUsed: {session.get('creditsUsed')}",
            f"- DB rows (candidates): {len(r.candidates)}",
            "",
        ]
    lines += ["## Checks", ""]
    for name, verdict in r.checks.items():
        lines.append(f"- {name}: {verdict}")
    lines.append("")
    return "\n".join(lines)


def summary_markdown(results: list[ScenarioResult], *, live: bool, model: str) -> str:
    check_names = ["filter-valid", "seen-invariant", "rate-learning", "top-up-math", "done-transition"]
    lines = [
        "# Creator-sourcing eval",
        "",
        f"- mode: {'live · ' + model if live else 'offline (ScriptedLLM)'} · IC: mock",
        f"- when: {datetime.now().isoformat(timespec='seconds')}",
        "",
        "| Scenario | Turns | Tool calls | " + " | ".join(check_names) + " | Error |",
        "|---|---|---|" + "---|" * len(check_names) + "---|",
    ]
    for r in results:
        calls = sum(len(t.tools) for t in r.turns)
        cells = " | ".join(r.checks.get(n, "—") for n in check_names)
        lines.append(f"| {r.scenario_id} | {len(r.turns)} | {calls} | {cells} | {r.error or '—'} |")
    lines += [
        "",
        "Checks: every combination of every stored filter version passes IC schema",
        "validation; no canonical handle appears twice in a campaign; observed",
        "unique/email rates replace model defaults after the first lookalike round;",
        "target = ceil(partners / collabRate); the session flips to done exactly when",
        "selected ≥ target.",
        "",
    ]
    return "\n".join(lines)


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------


async def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--scenario", help="run one scenario id")
    parser.add_argument("--live", action="store_true", help="real LLM plays the CM")
    parser.add_argument("--model", default="gpt-4o")
    args = parser.parse_args()

    ids = [args.scenario] if args.scenario else list(SCENARIOS)
    for sid in ids:
        if sid not in SCENARIOS:
            sys.exit(f"no scenario named {sid!r}")

    out_dir = _REPO_ROOT / "tmp" / "creator-sourcing-runs" / datetime.now().strftime("%Y%m%d-%H%M%S")
    (out_dir / "loop").mkdir(parents=True, exist_ok=True)

    await run_tool_fixtures(out_dir)
    print(f"  tools/: fixtures for {len({t for t, _ in TOOL_SEQUENCE})} tools")

    results = []
    for sid in ids:
        result = await run_scenario(sid, live=args.live, model=args.model)
        results.append(result)
        (out_dir / "loop" / f"{sid}.md").write_text(scenario_markdown(result, SCENARIOS[sid]["about"]))
        print(
            f"  {sid}: turns={len(result.turns)} "
            f"checks={sum(1 for v in result.checks.values() if v.startswith('pass'))}/"
            f"{len(result.checks)} error={result.error or '—'}"
        )

    (out_dir / "report.md").write_text(summary_markdown(results, live=args.live, model=args.model))
    print(f"\nreports: {out_dir}")


if __name__ == "__main__":
    asyncio.run(main())
