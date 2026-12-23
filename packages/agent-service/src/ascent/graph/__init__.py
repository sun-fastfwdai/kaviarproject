"""TikTok creator graph — grows our own creator database.

Reads the database, picks the best-scoring account to expand, walks its
following list page by page, commits each page, repeats. The pick is a score
(``run_graph_scheduler``) by default; the older LLM picker is
``run_graph_agent``. One-shot CLI is ``python -m ascent.graph``. The control
service (start, stop, watch) is ``python -m ascent.graph.http`` — same loop,
long-running, so it can move to Railway.
"""

from __future__ import annotations

from .agent import DEFAULT_GOAL, run_graph_agent
from .classify import Tags, classify
from .scheduler import run_graph_scheduler
from .store import AccountRow, PageStat, PgGraphStore, SeedState
from .tikhub import OutOfQuota, PrivateFollowing, Profile, TikHubClient
from .tools import GRAPH_TOOLSET, GraphRun, GraphToolContext

__all__ = [
    "AccountRow",
    "DEFAULT_GOAL",
    "GRAPH_TOOLSET",
    "GraphRun",
    "GraphToolContext",
    "OutOfQuota",
    "PageStat",
    "PgGraphStore",
    "PrivateFollowing",
    "Profile",
    "SeedState",
    "TikHubClient",
    "Tags",
    "classify",
    "run_graph_agent",
    "run_graph_scheduler",
]
