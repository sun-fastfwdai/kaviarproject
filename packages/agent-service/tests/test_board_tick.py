"""A live board must tell the tick to write reply drafts, not to stop and summarize."""

from __future__ import annotations

import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "plugins"))

from hermes_plugins.creator_ops import tools as creator_ops_tools  # noqa: E402


def test_live_board_next_step_drafts_before_it_summarizes() -> None:
    step = creator_ops_tools._board_next_step(
        {"campaignStage": "live", "byTurn": {"user": 2}},
        "내 차례 2 — Emails to review 2",
        0,
    )
    assert "create_draft" in step
    assert step.index("create_draft") < step.lower().index("say in one line")
    assert not step.lower().startswith("say in one line")


def test_undrafted_replies_are_reply_needed_not_emails_to_review() -> None:
    summary = creator_ops_tools._board_summary({
        "byTurn": {"user": 2, "them": 9, "done": 0},
        "actionCounts": {"review_reply": 2},
        "people": [
            {"action": "review_reply", "drafted": False},
            {"action": "review_reply", "drafted": False},
        ],
        "sendsToday": {"total": 12, "firstTouch": 11, "firstTouchLimit": 30},
    })
    assert "Reply needed 2" in summary
    assert "Emails to review" not in summary


def test_waiting_reply_drafts_stay_emails_to_review() -> None:
    summary = creator_ops_tools._board_summary({
        "byTurn": {"user": 1, "them": 0, "done": 0},
        "actionCounts": {"review_reply": 1},
        "people": [{"action": "review_reply", "drafted": True}],
        "sendsToday": {},
    })
    assert "Emails to review 1" in summary
    assert "Reply needed" not in summary
