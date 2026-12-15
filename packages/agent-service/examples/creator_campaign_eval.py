#!/usr/bin/env python3
"""Creator-campaign intake eval: kickoff → research → brief → search gate.

Drives the real CM conversation loop (``run_conversation``) with the real
creator-campaign plugin over three scenarios:

* **cold-link** — kickoff, then "here's the link + budget", then the rest
* **no-link**   — kickoff, then free-text fields only (no URL, no research)
* **dead-link** — kickoff, then a link whose fetch fails

Offline by default: a ScriptedLLM plays the CM (fast, $0, deterministic) and
the research tool reads a fixture page through the real HTML parser. With
``--live`` the CM is a real model (default gpt-4o, needs ``OPENAI_API_KEY``);
sites stay fixtures so the only live variable is the model's tool use.

Briefs persist to the plugin's file store under a temp HERMES_HOME (no
Postgres needed); saves are counted as "DB writes".

Usage (from packages/agent-service):

    .venv/bin/python examples/creator_campaign_eval.py
    .venv/bin/python examples/creator_campaign_eval.py --live --model gpt-4o
    .venv/bin/python examples/creator_campaign_eval.py --scenario cold-link

Outputs: ``<repo>/tmp/creator-campaign-intake-runs/<timestamp>/`` —
``loop/<scenario>.md`` per scenario, ``tools/<tool>.md`` fixtures, ``report.md``.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import sys
import tempfile
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path
from typing import Any, Optional

_HERE = Path(__file__).resolve()
_SERVICE_ROOT = _HERE.parents[1]  # packages/agent-service
_REPO_ROOT = _HERE.parents[3]
sys.path.insert(0, str(_SERVICE_ROOT / "src"))

KICKOFF_INTAKE = (_SERVICE_ROOT / "profiles" / "creator-campaign" / "KICKOFF.md").read_text(
    encoding="utf-8"
).strip()

from ascent.agent.conversation import run_conversation  # noqa: E402
from ascent.agent.llm import AssistantMessage, ScriptedLLM, ToolCall  # noqa: E402
from ascent.agent.system_prompt import build_system_prompt  # noqa: E402
from ascent.plugins import PluginLoader  # noqa: E402
from ascent.tools import ToolContext  # noqa: E402
from ascent.tools.registry import ToolRegistry  # noqa: E402

PLUGINS_DIR = _SERVICE_ROOT / "plugins"
SKILLS_DIR = _SERVICE_ROOT / "skills"
PLUGIN_TOOLS = [
    "campaign_proposal_save",
    "campaign_brief_create",
    "campaign_brief_update",
    "campaign_brief_get",
    "research_list",
    "research_get_section",
    "search_own_creators",
]
# Production CM also reads skills; without skill_view the model never sees the
# creator-campaign procedure and under-uses the tools.
TURN_TOOLS = PLUGIN_TOOLS + ["skills_list", "skill_view"]

REQUIRED = ["brand", "product", "target_audience", "budget", "platforms", "deliverables", "timeline"]


# ---------------------------------------------------------------------------
# Scenarios: user turns + a scripted CM for offline mode
# ---------------------------------------------------------------------------


def _msg(content: str) -> AssistantMessage:
    return AssistantMessage(content=content)


def _call(i: str, name: str, **args: Any) -> AssistantMessage:
    return AssistantMessage(tool_calls=[ToolCall(id=i, name=name, arguments=args)])


SCENARIOS: dict[str, dict[str, Any]] = {
    "cold-link": {
        "about": "새 캠페인 · 예산 → market brief 읽기(있으면) → proposal → 확정",
        "turns": [
            KICKOFF_INTAKE,
            "https://glowlab.example.com 이고 예산은 500만원 정도예요",
            "네 이대로 확정해 주세요.",
        ],
        "script": [
            _call("g1", "campaign_brief_get"),
            _msg("이번 캠페인 예산이 얼마예요?"),
            _call("r1", "research_list"),
            _call("r2", "research_get_section", url="https://glowlab.example.com", section="segments"),
            _call(
                "p1",
                "campaign_proposal_save",
                text=(
                    "GlowLab은 비타민 세럼을 만드는 클린뷰티 브랜드예요.\n\n"
                    "예산 500만원이면 나노 시딩이 맞아요. 틱톡에서 릴스 1개, 10월 공개를 제안해요."
                ),
            ),
            _msg("제안을 옆 카드에 정리했어요. 고칠 게 있으면 말해 주세요."),
            _call(
                "c1",
                "campaign_brief_create",
                fields={
                    "brand": "GlowLab",
                    "product": "비타민 세럼",
                    "budget": "500만원",
                    "platforms": ["tiktok"],
                    "deliverables": "릴스 1개",
                    "timeline": "10월",
                    "product_url": "https://glowlab.example.com",
                },
                criteria={"market": {"countries": ["United States"]}, "language": {"languages": ["en"]}},
            ),
            _msg("브리프를 확정했어요."),
        ],
    },
    "no-link": {
        "about": "링크 없이 텍스트만 → Environment / 말한 것으로 proposal",
        "turns": [
            KICKOFF_INTAKE,
            "링크는 없어요. 브랜드는 GlowLab이고 예산은 300만원이에요.",
        ],
        "script": [
            _call("g1", "campaign_brief_get"),
            _msg("이번 캠페인 예산이 얼마예요?"),
            _call(
                "p1",
                "campaign_proposal_save",
                text="GlowLab 예산 300만원으로 나노 시딩을 제안해요. 틱톡만 씁니다.",
            ),
            _msg("제안을 옆 카드에 정리했어요."),
        ],
    },
    "no-market-brief": {
        "about": "market brief 없음 → Environment만으로 proposal",
        "turns": [
            KICKOFF_INTAKE,
            "예산 200만원으로 가죠",
        ],
        "script": [
            _call("g1", "campaign_brief_get"),
            _msg("이번 캠페인 예산이 얼마예요?"),
            _call("r1", "research_list"),
            _call(
                "p1",
                "campaign_proposal_save",
                text="저장된 시장 조사는 없어서 브랜드 소개만으로 제안해요. 예산 200만원 나노 시딩.",
            ),
            _msg("제안을 옆 카드에 정리했어요. 시장 조사가 필요하면 리서치 화면에서 Ren에게 맡겨 주세요."),
        ],
    },
}


# ---------------------------------------------------------------------------
# Environment
# ---------------------------------------------------------------------------


def make_llm(live: bool, model: str, script: list[AssistantMessage]):
    if not live:
        return ScriptedLLM(list(script))
    api_key = os.getenv("OPENAI_API_KEY")
    if not api_key:
        sys.exit("--live needs OPENAI_API_KEY")
    from ascent.agent.llm import OpenAIClient

    return OpenAIClient(model=model, api_key=api_key, timeout=90.0)


class Env:
    """One isolated plugin registry + file brief store per scenario."""

    def __init__(self, scenario_id: str, home: Path):
        os.environ["HERMES_HOME"] = str(home)
        self.registry = ToolRegistry()
        self.loader = PluginLoader(registry=self.registry)
        loaded = self.loader.load(
            [PLUGINS_DIR], enabled=["creator-campaign", "market-research", "creator-sourcing"]
        )
        self.plugin = next(p.module for p in loaded if p.key == "creator-campaign")
        from ascent.tools import skills_tool  # registers on the global registry

        for name, schema, handler, emoji in (
            ("skills_list", skills_tool.SKILLS_LIST_SCHEMA, skills_tool._handle_list, "📚"),
            ("skill_view", skills_tool.SKILL_VIEW_SCHEMA, skills_tool._handle_view, "📖"),
        ):
            self.registry.register(name=name, toolset="skills", schema=schema, handler=handler, emoji=emoji)
        self.session_id = f"eval-{scenario_id}"
        self.ctx = ToolContext(
            session_key=f"ascent:cm:eval:{scenario_id}",
            session_id=self.session_id,
            campaign_id=None,  # file store — no Postgres dependency
            store=_NullStore(),
            skills_dir=str(SKILLS_DIR),
        )
        self.saves = 0
        self._count_saves()

    def _count_saves(self) -> None:
        brief = self.plugin.brief_mod
        real_save = getattr(brief, "_eval_orig_save", brief.save_brief)
        brief._eval_orig_save = real_save

        def counting_save(data):
            self.saves += 1
            return real_save(data)

        brief.save_brief = counting_save

    def brief_state(self) -> Optional[dict]:
        return self.plugin.brief_mod.load_brief(
            self.plugin.brief_mod.normalize_campaign_id(None, self.session_id)
        )

    def close(self) -> None:
        self.loader.unload_all()


class _NullStore:
    """No Postgres pool — forces the plugin's file store."""


# ---------------------------------------------------------------------------
# Run one scenario
# ---------------------------------------------------------------------------


@dataclass
class TurnLog:
    message: str
    reply: str = ""
    tools: list[str] = field(default_factory=list)
    error: Optional[str] = None


@dataclass
class ScenarioResult:
    scenario_id: str
    turns: list[TurnLog] = field(default_factory=list)
    brief: Optional[dict] = None
    saves: int = 0
    error: Optional[str] = None


async def run_scenario(scenario_id: str, *, live: bool, model: str) -> ScenarioResult:
    spec = SCENARIOS[scenario_id]
    home = Path(tempfile.mkdtemp(prefix=f"cc-eval-{scenario_id}-"))
    env = Env(scenario_id, home)
    result = ScenarioResult(scenario_id=scenario_id)
    llm = make_llm(live, model, spec["script"])
    system_prompt = build_system_prompt(str(SKILLS_DIR), campaign_id=None)
    history: list[dict] = []
    try:
        for message in spec["turns"]:
            log = TurnLog(message=message)
            result.turns.append(log)

            def on_tool(name: str, args: dict) -> None:
                preview = json.dumps(args, ensure_ascii=False, default=str)
                log.tools.append(f"{name} {preview[:140]}")

            try:
                out = await run_conversation(
                    llm=llm,
                    tools=env.registry.get_definitions(TURN_TOOLS),
                    registry=env.registry,
                    system_prompt=system_prompt,
                    user_message=message,
                    conversation_history=list(history),
                    ctx=env.ctx,
                    max_iterations=8,
                    on_tool=on_tool,
                )
            except Exception as exc:  # noqa: BLE001 - shown in the report
                log.error = f"{type(exc).__name__}: {exc}"
                result.error = log.error
                break
            log.reply = out["reply"]
            history.append({"role": "user", "content": message})
            history.append({"role": "assistant", "content": out["reply"]})
        result.brief = env.brief_state()
        result.saves = env.saves
    finally:
        env.close()
    return result


# ---------------------------------------------------------------------------
# Tool fixtures (tools/*.md)
# ---------------------------------------------------------------------------


TOOL_FIXTURES: dict[str, list[dict]] = {
    "campaign_brief_get": [{}, {"list_all": True}],
    "campaign_proposal_save": [
        {"text": "GlowLab 예산 500만원으로 나노 시딩을 제안해요."},
        {"text": "## bad markdown"},
    ],
    "research_list": [{}],
    "research_get_section": [
        {"url": "https://glowlab.example.com", "section": "segments"},
        {"section": "summary"},
    ],
}


async def run_tool_fixtures(out_dir: Path) -> None:
    home = Path(tempfile.mkdtemp(prefix="cc-eval-tools-"))
    env = Env("tools", home)
    tools_dir = out_dir / "tools"
    tools_dir.mkdir(parents=True, exist_ok=True)
    try:
        for tool, fixtures in TOOL_FIXTURES.items():
            lines = [f"# `{tool}`", ""]
            for args in fixtures:
                raw = await env.registry.dispatch(tool, args, env.ctx)
                try:
                    shown = json.dumps(json.loads(raw), ensure_ascii=False, indent=2)
                except json.JSONDecodeError:
                    shown = raw
                lines += [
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
            (tools_dir / f"{tool}.md").write_text("\n".join(lines))
    finally:
        env.close()


# ---------------------------------------------------------------------------
# Reports
# ---------------------------------------------------------------------------


def scenario_markdown(r: ScenarioResult, about: str) -> str:
    lines = [f"# {r.scenario_id}", "", about, ""]
    for i, t in enumerate(r.turns):
        shown = t.message if not t.message.startswith("[kickoff") else "(kickoff — CM speaks first)"
        lines += [f"## Turn {i + 1}", "", f"> {shown}", ""]
        for call in t.tools:
            lines.append(f"- 🔧 `{call}`")
        if t.tools:
            lines.append("")
        if t.error:
            lines += [f"**Turn error:** `{t.error}`", ""]
        else:
            lines += [f"**CM:** {t.reply}", ""]
    lines += ["## Stored brief", ""]
    if r.brief is None:
        lines += ["(none — nothing was written)", ""]
    else:
        fields = r.brief.get("fields", {})
        sources = r.brief.get("sources", {})
        lines += ["| Field | Value | Source |", "|---|---|---|"]
        for name, value in fields.items():
            if value in (None, "", []):
                continue
            lines.append(
                f"| {name} | {json.dumps(value, ensure_ascii=False)[:60]} | {sources.get(name, '—')} |"
            )
        missing = [f for f in REQUIRED if not fields.get(f)]
        lines += [
            "",
            f"- version: {r.brief.get('version')}",
            f"- missing: {', '.join(missing) or '—'}",
            f"- search_run_at_version: {r.brief.get('search_run_at_version')}",
        ]
    lines += ["", f"**Brief saves (DB writes): {r.saves}**", ""]
    return "\n".join(lines)


def summary_markdown(results: list[ScenarioResult], *, live: bool, model: str) -> str:
    lines = [
        "# Creator-campaign intake eval",
        "",
        f"- mode: {'live · ' + model if live else 'offline (ScriptedLLM)'}",
        f"- when: {datetime.now().isoformat(timespec='seconds')}",
        "",
        "| Scenario | Turns | Tool calls | Brief saves | Missing after | Search ran | Error |",
        "|---|---|---|---|---|---|---|",
    ]
    for r in results:
        fields = (r.brief or {}).get("fields", {})
        missing = [f for f in REQUIRED if not fields.get(f)]
        searched = (r.brief or {}).get("search_run_at_version") is not None
        calls = sum(len(t.tools) for t in r.turns)
        lines.append(
            f"| {r.scenario_id} | {len(r.turns)} | {calls} | {r.saves} "
            f"| {', '.join(missing) or '—'} | {'yes' if searched else 'no'} | {r.error or '—'} |"
        )
    lines += [
        "",
        "Checks: kickoff turn writes nothing; a shared URL triggers research and",
        "inferred fields carry a `site` source; the search gate only passes once",
        "every required field is filled.",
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

    out_dir = _REPO_ROOT / "tmp" / "creator-campaign-intake-runs" / datetime.now().strftime("%Y%m%d-%H%M%S")
    (out_dir / "loop").mkdir(parents=True, exist_ok=True)

    await run_tool_fixtures(out_dir)
    print(f"  tools/: fixtures for {len(TOOL_FIXTURES)} tools")

    results = []
    for sid in ids:
        result = await run_scenario(sid, live=args.live, model=args.model)
        results.append(result)
        (out_dir / "loop" / f"{sid}.md").write_text(scenario_markdown(result, SCENARIOS[sid]["about"]))
        fields = (result.brief or {}).get("fields", {})
        missing = [f for f in REQUIRED if not fields.get(f)]
        print(
            f"  {sid}: turns={len(result.turns)} saves={result.saves} "
            f"missing={len(missing)} error={result.error or '—'}"
        )

    (out_dir / "report.md").write_text(summary_markdown(results, live=args.live, model=args.model))
    print(f"\nreports: {out_dir}")


if __name__ == "__main__":
    asyncio.run(main())
