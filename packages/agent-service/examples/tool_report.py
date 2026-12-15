#!/usr/bin/env python3
"""Per-tool status reports for the intake specialist, from pytest results.

Runs the intake suite with ``--junitxml`` (or reads an existing XML via
``--junit``), then renders one markdown report per tool group:

* ``intake_extract.md``   — T1 fetch_site + T2 extract_intake_patch
* ``intake_questions.md`` — T4 validate_intake_draft + T5 next_intake_questions

Each report: purpose and schema, unit results with failure messages, live
results (or why they were skipped), one worked input/output example, and open
issues. Live tests are included only when ``ASCENT_LIVE_INTAKE_TEST=1`` was set
for the pytest run.

Usage (from packages/agent-service):

    .venv/bin/python examples/tool_report.py
    .venv/bin/python examples/tool_report.py --junit path/to/results.xml

Outputs: ``<repo>/tmp/intake-tools/<timestamp>/``.
"""

from __future__ import annotations

import argparse
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Optional

_HERE = Path(__file__).resolve()
_SERVICE_ROOT = _HERE.parents[1]
_REPO_ROOT = _HERE.parents[3]


@dataclass
class Case:
    file: str  # test module, e.g. "test_fetch"
    name: str
    outcome: str  # passed | failed | skipped
    detail: str = ""


#: Which test modules feed which report.
GROUPS: dict[str, dict[str, object]] = {
    "intake_extract.md": {
        "title": "T1 fetch_site + T2 extract_intake_patch",
        "purpose": (
            "Fetch the brand site's visible text (`ascent/fetch.py`: scheme fix-up, "
            "10s timeout, script/style stripped, 8k cap) and turn one user message "
            "plus that text into two typed patches (`intake/extract.py`): `explicit` "
            "for what the user stated, `inferred` for what was read off the site. "
            "One forced tool call (`record_campaign_intake`), schema derived from "
            "`CampaignIntakePatch`. Money, stock, dates and percentages can never "
            "be inferred."
        ),
        "example": (
            "**In** — message: `Our site is https://glowlab.example and budget is "
            "$2,500.` + site text: `GlowLab. Vegan skincare for sensitive skin…`\n\n"
            "**Out** — explicit: `{budget: 2500.0, product_url: …}` · inferred: "
            "`{product_category: skincare, target_audience: women in their 20s with "
            "sensitive skin, brand_tone: calm and genuine}`"
        ),
        "modules": ["test_fetch", "test_extract", "test_extract_site"],
        "live_modules": ["test_live_extraction"],
    },
    "intake_questions.md": {
        "title": "T4 validate_intake_draft + T5 next_intake_questions",
        "purpose": (
            "Pure, deterministic validation (`intake/validation.py`). Requiredness "
            "is derived from the Planner (`BLOCKING_FIELDS` + a probe brief), never "
            "restated. `next_intake_questions` picks at most 2 questions in a fixed "
            "order: invalid, then missing, then unconfirmed. `target_audience` and "
            "`brand_tone` have question copy but never block readiness."
        ),
        "example": (
            "**In** — a draft with identity fields only.\n\n"
            "**Out** — missing: `[budget, platforms, target_country]` · questions: "
            "`budget` (\"What's the total campaign budget?\"), `platforms`."
        ),
        "modules": ["test_validation"],
        "live_modules": [],
    },
}


def collect(junit_path: Path) -> list[Case]:
    cases: list[Case] = []
    for tc in ET.parse(junit_path).getroot().iter("testcase"):
        module = (tc.get("classname") or "").split(".")[-1]
        failure = tc.find("failure") if tc.find("failure") is not None else tc.find("error")
        skipped = tc.find("skipped")
        if failure is not None:
            outcome, detail = "failed", (failure.get("message") or "")[:300]
        elif skipped is not None:
            outcome, detail = "skipped", (skipped.get("message") or "")[:200]
        else:
            outcome, detail = "passed", ""
        cases.append(Case(file=module, name=tc.get("name") or "?", outcome=outcome, detail=detail))
    return cases


def _section(cases: list[Case], heading: str, *, skip_note: Optional[str] = None) -> list[str]:
    lines = [f"## {heading}", ""]
    if not cases:
        lines += [skip_note or "_No tests found._", ""]
        return lines
    passed = sum(1 for c in cases if c.outcome == "passed")
    failed = [c for c in cases if c.outcome == "failed"]
    skipped = [c for c in cases if c.outcome == "skipped"]
    lines.append(f"**{passed} passed · {len(failed)} failed · {len(skipped)} skipped**")
    lines.append("")
    for c in cases:
        mark = {"passed": "PASS", "failed": "FAIL", "skipped": "SKIP"}[c.outcome]
        lines.append(f"- [{mark}] `{c.file}::{c.name}`")
        if c.detail:
            lines.append(f"  - {c.detail}")
    lines.append("")
    return lines


def render(name: str, spec: dict[str, object], cases: list[Case]) -> str:
    unit = [c for c in cases if c.file in spec["modules"]]
    live = [c for c in cases if c.file in spec["live_modules"]]
    failed = [c for c in unit + live if c.outcome == "failed"]

    lines = [
        f"# {spec['title']}",
        "",
        f"_Generated {datetime.now().isoformat(timespec='seconds')}_",
        "",
        "## Purpose and schema",
        "",
        str(spec["purpose"]),
        "",
    ]
    lines += _section(unit, "Unit results (offline, scripted)")
    if spec["live_modules"]:
        note = (
            "_Live tests were not part of this pytest run "
            "(set `ASCENT_LIVE_INTAKE_TEST=1`)._"
        )
        lines += _section(live, "Live results", skip_note=note)
    lines += ["## Worked example", "", str(spec["example"]), "", "## Issues and next steps", ""]
    if failed:
        lines += [f"- Fix {len(failed)} failing test(s) listed above.", ""]
    else:
        lines += ["- None open. All selected tests pass.", ""]
    return "\n".join(lines)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--junit", type=Path, help="existing junit XML; otherwise pytest runs")
    args = parser.parse_args()

    if args.junit:
        junit_path = args.junit
    else:
        junit_path = Path(tempfile.mkdtemp()) / "intake-junit.xml"
        proc = subprocess.run(
            [sys.executable, "-m", "pytest", "tests/intake/", "-q", f"--junitxml={junit_path}"],
            cwd=_SERVICE_ROOT,
        )
        if not junit_path.exists():
            sys.exit(f"pytest produced no junit xml (exit {proc.returncode})")

    cases = collect(junit_path)
    out_dir = _REPO_ROOT / "tmp" / "intake-tools" / datetime.now().strftime("%Y%m%d-%H%M%S")
    out_dir.mkdir(parents=True, exist_ok=True)
    for name, spec in GROUPS.items():
        (out_dir / name).write_text(render(name, spec, cases))
        print(f"  {out_dir / name}")


if __name__ == "__main__":
    main()
