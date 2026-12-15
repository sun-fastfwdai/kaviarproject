"""One pass of the pipeline with the network replaced.

The site is an ``httpx.MockTransport``, search is an injected function and the
model is a scripted submit call, so these tests exercise the ordering that
matters — site first, compliance searched only after the class is guessed — and
the two decisions the run makes on its own: server-owned fields, and "a brief
that fails the gate is returned but not saved".
"""

from __future__ import annotations

import json
from typing import Any

import httpx
import pytest
from ascent.agent.llm import AssistantMessage, CompletionOptions, ScriptedLLM, ToolCall
from research import MarketResearchInput, ResearchError, run_market_research
from research.brand import fetch_page
from research.prompts import SUBMIT_TOOL_NAME
from research.search import SearchHit
from research.store import FileBriefStore

from .conftest import SITE, good_brief

LANDING = """
<html><head><title>Melixir — 비건 스킨케어</title>
<meta name="description" content="병풀 70% 진정 크림"></head>
<body>
  <h1>Melixir</h1>
  <p>비건 인증 진정 크림 ₩28,000</p>
  <p>잡티를 옅게 하는 미백 기능성. 나이아신아마이드 함유.</p>
  <a href="/products/rescue-cream">Vegan Rescue Cream</a>
  <a href="/pages/about">About</a>
</body></html>
"""

PDP = """
<html><head><title>Vegan Rescue Cream</title></head>
<body><p>60mL ₩28,000 · 병풀추출물 70% · 피부과 테스트 완료</p></body></html>
"""


def site_transport(**overrides: int) -> httpx.MockTransport:
    """Serve the brand's pages; anything else 404s (the reader included)."""

    def handler(request: httpx.Request) -> httpx.Response:
        path = request.url.path
        status = overrides.get(path)
        if status:
            return httpx.Response(status, text="blocked")
        if path in ("", "/"):
            return httpx.Response(200, text=LANDING, headers={"content-type": "text/html"})
        if path.startswith("/products/"):
            return httpx.Response(200, text=PDP, headers={"content-type": "text/html"})
        if path.startswith("/pages/"):
            return httpx.Response(200, text="<html><body><p>비건 인증 브랜드</p></body></html>")
        return httpx.Response(404, text="nope")

    return httpx.MockTransport(handler)


async def fake_search(query: str, max_results: int) -> list[SearchHit]:
    return [
        SearchHit(
            title=f"result for {query}",
            url=f"https://example.com/{abs(hash(query)) % 1000}",
            snippet="$28 · vegan cica cream",
            query=query,
        )
    ]


def submit(payload: dict[str, Any] | None = None) -> AssistantMessage:
    return AssistantMessage(
        tool_calls=[ToolCall(id="c1", name=SUBMIT_TOOL_NAME, arguments=payload or good_brief())]
    )


async def run(llm, *, store=None, **kw) -> Any:
    return await run_market_research(
        MarketResearchInput(url=SITE),
        llm,
        store=store,
        transport=site_transport(),
        search=fake_search,
        mode="live",
        **kw,
    )


# ---------------------------------------------------------------------------
# The happy path
# ---------------------------------------------------------------------------


async def test_one_pass_produces_a_saved_brief(tmp_path) -> None:
    llm = ScriptedLLM([submit()])
    store = FileBriefStore(tmp_path)
    result = await run(llm, store=store)

    assert result.problems == []
    assert result.saved is True
    assert result.attempts == 1
    assert result.mode == "live"
    assert result.brief.brand.name == "Melixir"
    # Saved under the id the HTTP GET route will be asked for.
    assert await store.load(result.brief_id) is not None


async def test_the_run_owns_url_version_and_pages_not_the_model() -> None:
    lying = good_brief()
    lying["url"] = "https://competitor.example"
    lying["schema_version"] = "99"
    lying["brand"]["pages"] = ["https://competitor.example/made-up"]

    result = await run(ScriptedLLM([submit(lying)]))

    assert result.brief.url == SITE
    assert result.brief.schema_version == "1.0"
    # Only pages actually fetched may appear in the citation trail.
    assert result.brief.brand.pages == result.pages_read
    assert all(p.startswith(SITE) for p in result.brief.brand.pages)


async def test_synthesis_is_a_forced_tool_call_at_temperature_zero() -> None:
    llm = ScriptedLLM([submit()])
    await run(llm)

    options: CompletionOptions | None = llm.options[0]
    assert options is not None
    assert options.temperature == 0.0
    assert options.force_tool == SUBMIT_TOOL_NAME
    assert [t["function"]["name"] for t in llm.tool_sets[0]] == [SUBMIT_TOOL_NAME]


async def test_compliance_questions_come_from_what_the_site_says() -> None:
    """The class hint is read off the page, so the run asks cosmetic questions
    and quotes the site's own regulated sentence back at search."""
    seen: list[str] = []

    async def spy(query: str, max_results: int) -> list[SearchHit]:
        seen.append(query)
        return await fake_search(query, max_results)

    result = await run_market_research(
        MarketResearchInput(url=SITE),
        ScriptedLLM([submit()]),
        transport=site_transport(),
        search=spy,
        mode="live",
    )

    assert result.hint["product_class"] == "cosmetic"
    joined = " ".join(seen).lower()
    assert "mocra" in joined or "cosmetic" in joined
    assert "미백" in " ".join(seen)
    assert any("instagram" in q for q in seen)
    assert any("site:amazon.com" in q for q in seen)
    assert [b["label"] for b in result.searches] == ["시장", "경쟁·VoC", "compliance", "채널"]


# ---------------------------------------------------------------------------
# Repair and refusal
# ---------------------------------------------------------------------------


async def test_a_missing_competitor_kind_gets_one_repair_turn() -> None:
    broken = good_brief()
    broken["competitors"] = [c for c in broken["competitors"] if c["kind"] != "substitute"]
    llm = ScriptedLLM([submit(broken), submit()])

    result = await run(llm)

    assert result.attempts == 2
    assert result.problems == []
    # The repair turn told the model what was wrong instead of asking again.
    repair = llm.calls[1][-1]
    assert repair["role"] == "user"
    assert "대체재" in repair["content"]


async def test_a_brief_that_fails_twice_is_returned_but_never_saved(tmp_path) -> None:
    broken = good_brief()
    broken["segments"] = broken["segments"][:1]
    store = FileBriefStore(tmp_path)

    result = await run(ScriptedLLM([submit(broken), submit(broken)]), store=store)

    assert result.attempts == 2
    assert any("고객군" in p for p in result.problems)
    assert result.saved is False
    assert await store.list_ids() == []
    # Still readable — a flawed brief beats an error the operator cannot act on.
    assert result.brief.headline


async def test_prose_instead_of_a_submission_is_a_failed_run() -> None:
    llm = ScriptedLLM([AssistantMessage(content="브리프를 산문으로 써드릴게요")])
    with pytest.raises(ResearchError) as exc:
        await run(llm)
    assert exc.value.code == "NO_SUBMISSION"


async def test_output_that_does_not_match_the_schema_is_a_failed_run() -> None:
    llm = ScriptedLLM([submit({"headline": "좋은 브랜드"}), submit({"headline": "좋은 브랜드"})])
    with pytest.raises(ResearchError) as exc:
        await run(llm)
    assert exc.value.code == "BRIEF_INVALID"
    assert exc.value.problems


async def test_an_unreadable_site_stops_the_run_before_the_model() -> None:
    llm = ScriptedLLM([submit()])
    with pytest.raises(ResearchError) as exc:
        await run_market_research(
            MarketResearchInput(url=SITE),
            llm,
            transport=site_transport(**{"/": 403}),
            search=fake_search,
            mode="live",
        )
    assert exc.value.code == "SITE_UNREADABLE"
    assert llm.calls == []  # no tokens spent on a site nobody could read


async def test_no_url_is_rejected_without_touching_anything() -> None:
    with pytest.raises(ResearchError) as exc:
        await run_market_research(MarketResearchInput(url="  "), ScriptedLLM([]))
    assert exc.value.code == "URL_REQUIRED"


async def test_live_without_a_model_says_so_rather_than_guessing() -> None:
    with pytest.raises(ResearchError) as exc:
        await run_market_research(MarketResearchInput(url=SITE), None, mode="live")
    assert exc.value.code == "LLM_NOT_CONFIGURED"


# ---------------------------------------------------------------------------
# Mock mode
# ---------------------------------------------------------------------------


async def test_mock_mode_needs_no_model_no_site_and_no_search() -> None:
    result = await run_market_research(MarketResearchInput(url=SITE), None, mode="mock")

    assert result.mode == "mock"
    assert result.brief.url == SITE
    assert result.searches == []
    assert result.saved is False  # nowhere to save it without a store


async def test_a_mock_brief_is_saved_like_any_other(tmp_path) -> None:
    """Past the run, mock must behave like live: the screen and the research
    chat both find their subject by loading a saved id."""
    store = FileBriefStore(tmp_path)
    result = await run_market_research(
        MarketResearchInput(url=SITE), None, store=store, mode="mock"
    )

    assert result.saved is True
    assert await store.load(result.brief_id) is not None


async def test_the_fixture_brief_passes_the_same_gate_as_a_live_one() -> None:
    from research import sanitize_brief

    result = await run_market_research(MarketResearchInput(url=SITE), None, mode="mock")
    assert sanitize_brief(result.brief.model_dump(mode="json")).ok


async def test_mock_mode_is_reachable_by_env(monkeypatch) -> None:
    monkeypatch.setenv("MARKET_RESEARCH_MODE", "mock")
    result = await run_market_research(MarketResearchInput(url=SITE), None)
    assert result.mode == "mock"


async def test_env_defaults_to_live_on_the_service(monkeypatch) -> None:
    """The web app defaults to mock; a call that reached the service wants a
    real brief, and must fail loudly rather than serve the fixture."""
    monkeypatch.delenv("MARKET_RESEARCH_MODE", raising=False)
    with pytest.raises(ResearchError) as exc:
        await run_market_research(MarketResearchInput(url=SITE), None)
    assert exc.value.code == "LLM_NOT_CONFIGURED"


# ---------------------------------------------------------------------------
# Progress
# ---------------------------------------------------------------------------


def _steps(seen: list[tuple[str, str, str]]) -> list[tuple[str, str]]:
    return [(step, status) for step, status, _detail in seen]


async def test_every_stage_is_reported_as_it_happens(tmp_path) -> None:
    seen: list[tuple[str, str, str]] = []
    await run(
        ScriptedLLM([submit()]),
        store=FileBriefStore(tmp_path),
        on_step=lambda step, status, detail="": seen.append((step, status, detail)),
    )

    pairs = _steps(seen)
    # Every stage opens before it closes, and the run ends saved.
    for stage in ("fetch", "search_market", "classify", "search_rest", "synthesize", "save"):
        assert (stage, "started") in pairs, stage
        assert pairs.index((stage, "started")) < pairs.index((stage, "done")), stage
    assert pairs[-1] == ("save", "done")
    assert not any(status == "failed" for _stage, status in pairs)
    # The detail is what a person reads, so it has to say something.
    assert any(step == "classify" and "cosmetic" in detail for step, _s, detail in seen)


async def test_a_run_reports_nothing_when_nobody_is_watching(tmp_path) -> None:
    """``on_step`` is optional — the default path must not need one."""
    result = await run(ScriptedLLM([submit()]), store=FileBriefStore(tmp_path))
    assert result.saved is True


async def test_an_unreadable_site_is_reported_as_a_failed_fetch() -> None:
    seen: list[tuple[str, str, str]] = []
    with pytest.raises(ResearchError):
        await run_market_research(
            MarketResearchInput(url=SITE),
            ScriptedLLM([submit()]),
            transport=site_transport(**{"/": 403}),
            search=fake_search,
            mode="live",
            on_step=lambda step, status, detail="": seen.append((step, status, detail)),
        )
    assert ("fetch", "failed") in _steps(seen)
    assert ("synthesize", "started") not in _steps(seen)


async def test_a_brief_that_fails_the_gate_reports_save_as_failed(tmp_path) -> None:
    broken = good_brief()
    broken["segments"] = broken["segments"][:1]
    seen: list[tuple[str, str, str]] = []

    await run(
        ScriptedLLM([submit(broken), submit(broken)]),
        store=FileBriefStore(tmp_path),
        on_step=lambda step, status, detail="": seen.append((step, status, detail)),
    )
    assert ("save", "failed") in _steps(seen)
    assert ("save", "done") not in _steps(seen)


async def test_a_watcher_that_raises_does_not_lose_the_brief(tmp_path) -> None:
    """A closed stream is the watcher's problem, not the run's."""

    def boom(_step: str, _status: str, _detail: str = "") -> None:
        raise RuntimeError("client went away")

    result = await run(ScriptedLLM([submit()]), store=FileBriefStore(tmp_path), on_step=boom)
    assert result.saved is True


# ---------------------------------------------------------------------------
# The store round-trip
# ---------------------------------------------------------------------------


async def test_a_saved_brief_reloads_as_the_same_document(tmp_path) -> None:
    store = FileBriefStore(tmp_path)
    result = await run(ScriptedLLM([submit()]), store=store)

    reloaded = await store.load(result.brief_id)
    assert reloaded is not None
    assert reloaded.model_dump(mode="json") == result.brief.model_dump(mode="json")


async def test_a_file_written_by_an_older_schema_fails_to_load(tmp_path) -> None:
    store = FileBriefStore(tmp_path)
    path = tmp_path / "legacy-brand.json"
    path.write_text(json.dumps({"headline": "옛 스키마"}), encoding="utf-8")
    assert await store.load("legacy-brand") is None


async def test_a_brief_saved_before_presence_still_loads(tmp_path) -> None:
    store = FileBriefStore(tmp_path)
    result = await run(ScriptedLLM([submit()]), store=store)
    path = store.path_for(result.brief_id)
    raw = json.loads(path.read_text(encoding="utf-8"))
    raw.pop("presence")
    path.write_text(json.dumps(raw), encoding="utf-8")

    reloaded = await store.load(result.brief_id)
    assert reloaded is not None
    assert reloaded.presence == []


async def test_offsite_channel_links_survive_the_same_host_filter() -> None:
    html = """<html><body>
      <a href="https://www.instagram.com/melixir_official/">ig</a>
      <a href="https://www.amazon.com/s?k=melixir">amazon</a>
      <a href="https://example.com/blog">not a channel</a>
      <a href="/products/rescue-cream">pdp</a>
    </body></html>"""

    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, text=html, headers={"content-type": "text/html"})

    page = await fetch_page("https://melixir.com", transport=httpx.MockTransport(handler))
    assert page.social_links == [
        "https://www.instagram.com/melixir_official/",
        "https://www.amazon.com/s?k=melixir",
    ]
    assert all("instagram.com" not in link for link in page.links)


async def test_tikhub_counts_replace_what_the_model_wrote() -> None:
    """The measured Instagram row wins. TikTok and Amazon stay the model's."""
    html = LANDING.replace(
        "</body>",
        '<a href="https://www.instagram.com/melixir_official/">ig</a></body>',
    )

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.host != "melixir.com":
            return httpx.Response(404, text="channel pages are not the source")
        path = request.url.path
        if path in ("", "/"):
            return httpx.Response(200, text=html, headers={"content-type": "text/html"})
        if path.startswith("/products/"):
            return httpx.Response(200, text=PDP, headers={"content-type": "text/html"})
        if path.startswith("/pages/"):
            return httpx.Response(200, text="<html><body><p>비건 인증 브랜드</p></body></html>")
        return httpx.Response(404, text="nope")

    class Stub:
        async def measure(self, urls: list[str]) -> list[dict[str, str]]:
            assert any("instagram.com/melixir_official" in url for url in urls)
            return [
                {
                    "platform": "instagram",
                    "status": "active",
                    "handle": "@melixir_official",
                    "url": "https://www.instagram.com/melixir_official/",
                    "followers": "48,200",
                    "items": "312",
                    "last_activity": "2026-09-01",
                    "note": "TikHub. 최근 게시 2026-09-01. 90일 안이면 활동 중.",
                    "evidence": ["https://www.instagram.com/melixir_official/"],
                }
            ]

    lying = good_brief()
    lying["presence"][0]["followers"] = "9"
    llm = ScriptedLLM([submit(lying)])
    result = await run_market_research(
        MarketResearchInput(url=SITE),
        llm,
        transport=httpx.MockTransport(handler),
        search=fake_search,
        channel_client=Stub(),  # type: ignore[arg-type]
        mode="live",
    )

    by_platform = {row.platform: row for row in result.brief.presence}
    assert by_platform["instagram"].followers == "48,200"
    assert by_platform["instagram"].last_activity == "2026-09-01"
    assert by_platform["tiktok"].followers == "1,204"
    assert "리셀러" in by_platform["amazon"].note
    assert result.problems == []
    user = llm.calls[0][1]["content"]
    assert "TikHub로 측정한 채널" in user
    assert "48,200" in user
    assert not any("instagram.com" in failure for failure in result.fetch_failures)
