"""SKILL.md frontmatter parsing + one-line summaries."""

from __future__ import annotations

import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))

from ascent.skill_meta import first_heading_or_line, parse_frontmatter, skill_summary  # noqa: E402

_HERMES_SKILL = """\
---
name: creator-campaign
description: Intake-gated creator search driven by a campaign brief.
version: 0.1.0
platforms: [linux, macos, windows]
metadata:
  hermes:
    tags: [marketing, influencer]
---

# Creator Campaign Skill

Body text.
"""


def test_parse_frontmatter_splits_meta_and_body():
    meta, body = parse_frontmatter(_HERMES_SKILL)
    assert meta["name"] == "creator-campaign"
    assert meta["version"] == "0.1.0"
    assert meta["platforms"] == ["linux", "macos", "windows"]
    assert body.lstrip().startswith("# Creator Campaign Skill")


def test_no_frontmatter_is_passthrough():
    text = "# Sourcing Specialist\n\nFind creators."
    assert parse_frontmatter(text) == ({}, text)
    assert skill_summary(text) == "Sourcing Specialist"
    assert first_heading_or_line("\n\nplain first line\n# later") == "plain first line"


def test_summary_prefers_description_then_heading():
    assert skill_summary(_HERMES_SKILL) == "Intake-gated creator search driven by a campaign brief."
    no_desc = "---\nname: x\n---\n# Heading Wins\n"
    assert skill_summary(no_desc) == "Heading Wins"
    assert skill_summary("---\nname: x\n---\n") == ""


def test_summary_is_single_line_and_bounded():
    long_desc = "---\ndescription: " + "word " * 100 + "\n---\n# H\n"
    summary = skill_summary(long_desc, max_chars=40)
    assert len(summary) <= 40 and summary.endswith("…") and "\n" not in summary


def test_malformed_frontmatter_falls_back_to_body():
    text = "---\n: [unclosed\n---\n# Still Readable\n"
    assert skill_summary(text) == "Still Readable"
