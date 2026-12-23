"""LLM bio enrichment for bios heuristics miss."""

from __future__ import annotations

import os
import sys

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "..", "src"))

from ascent.agent.llm import AssistantMessage, ScriptedLLM, ToolCall  # noqa: E402
from ascent.graph.location_llm import (  # noqa: E402
    ENRICH_TOOL_NAME,
    extract_bio_enrichment,
)
from ascent.graph.tools import GraphRun, _flush_enrichment, _queue_enrichment  # noqa: E402
from ascent.graph.store import AccountRow, tag_accounts  # noqa: E402
from ascent.graph.tikhub import RawAccount  # noqa: E402
from graph_fakes import FakeTikHub, MemoryGraphStore  # noqa: E402


@pytest.mark.asyncio
async def test_llm_reads_state_abbreviations_and_topics() -> None:
    rows = [
        {
            "username": "hannah.daughertyugc",
            "name": "hannah",
            "bio": "UGC | PA\nMotherhood, Lifestyle, Wellness, Beauty\n"
            "Email for inquiries: hannahdaughertyugc@gmail.com",
        },
        {
            "username": "createwithteresa",
            "name": "teresa",
            "bio": "🎀 Beauty•Lifestyle•Parenting +more\n📍SAHM | CA\n"
            "📩 hello@createwithteresa.com",
        },
    ]
    llm = ScriptedLLM(
        [
            AssistantMessage(
                tool_calls=[
                    ToolCall(
                        id="1",
                        name=ENRICH_TOOL_NAME,
                        arguments={
                            "items": [
                                {
                                    "id": "hannah.daughertyugc",
                                    "city": "pennsylvania",
                                    "metro": "other",
                                    "country": "United States",
                                    "topics": ["mom", "lifestyle", "wellness", "beauty"],
                                },
                                {
                                    "id": "createwithteresa",
                                    "city": "california",
                                    "metro": "california",
                                    "country": "United States",
                                    "topics": ["lifestyle", "mom", "beauty"],
                                },
                            ]
                        },
                    )
                ]
            )
        ]
    )
    guesses = await extract_bio_enrichment(rows=rows, llm=llm)
    by = {g.username: g for g in guesses}
    assert by["hannah.daughertyugc"].metro == "other"
    assert by["hannah.daughertyugc"].city == "pennsylvania"
    assert "mom" in by["hannah.daughertyugc"].topics
    # "beauty" is not in TOPIC_KEYS — dropped.
    assert "beauty" not in by["hannah.daughertyugc"].topics
    assert by["createwithteresa"].metro == "california"
    assert llm.options[0].force_tool == ENRICH_TOOL_NAME


@pytest.mark.asyncio
async def test_bad_metro_key_is_dropped_to_unknown() -> None:
    llm = ScriptedLLM(
        [
            AssistantMessage(
                tool_calls=[
                    ToolCall(
                        id="1",
                        name=ENRICH_TOOL_NAME,
                        arguments={
                            "items": [
                                {
                                    "id": "x",
                                    "city": "atlantis",
                                    "metro": "atlantis",
                                    "country": None,
                                    "topics": ["lifestyle"],
                                }
                            ]
                        },
                    )
                ]
            )
        ]
    )
    guesses = await extract_bio_enrichment(
        rows=[{"username": "x", "name": "x", "bio": "atlantis"}], llm=llm
    )
    assert len(guesses) == 1
    assert guesses[0].metro is None
    assert guesses[0].topics == ["lifestyle"]


@pytest.mark.asyncio
async def test_crawl_queues_unresolved_bios_and_flushes_in_batches() -> None:
    store = MemoryGraphStore()
    llm = ScriptedLLM(
        [
            AssistantMessage(
                tool_calls=[
                    ToolCall(
                        id="1",
                        name=ENRICH_TOOL_NAME,
                        arguments={
                            "items": [
                                {
                                    "id": "pa_creator",
                                    "city": "pennsylvania",
                                    "metro": "other",
                                    "country": "United States",
                                    "topics": ["mom"],
                                }
                            ]
                        },
                    )
                ]
            )
        ]
    )
    run = GraphRun(
        run_id="r1",
        goal="t",
        max_requests=10,
        store=store,
        client=FakeTikHub({}),
        llm=llm,
        enrich_batch_size=1,
        enrich_during_crawl=True,
    )
    rows = tag_accounts(
        [
            RawAccount(
                username="pa_creator",
                name="hannah",
                bio="UGC | PA\nmotherhood lifestyle",
                followers=1000,
                following=10,
                hearts=100,
                videos=5,
            ),
            RawAccount(
                username="la_known",
                name="mia",
                bio="ugc 📍los angeles",
                followers=1000,
                following=10,
                hearts=100,
                videos=5,
            ),
        ]
    )
    await store.commit_page(
        seed="seed", page_index=1, rows=rows, next_page_id=None, run_id="r1", requests_used=1
    )
    _queue_enrichment(run, rows)
    # Only the unresolved bio is queued; LA was tagged by heuristics.
    assert [q["username"] for q in run.enrich_queue] == ["pa_creator"]
    await _flush_enrichment(run, force=True)
    assert store.accounts["pa_creator"]["metro"] == "other"
    assert "mom" in __import__("json").loads(store.accounts["pa_creator"]["topics"])
    assert store.accounts["la_known"]["metro"] == "la"
