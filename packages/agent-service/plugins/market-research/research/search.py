"""Public-web search, returning hits the brief can cite.

Ported from ``packages/model-arena/web_research.py`` rather than imported: the
brief is not a debate, and depending on the arena package would tie a shipping
feature to code that is being retired. The port changes one thing that matters —
results come back as :class:`SearchHit` objects instead of a markdown blob, so a
URL stays attached to the sentence it supports. Every claim in a brief needs a
link, and a formatted string cannot promise that.

Tavily when ``TAVILY_API_KEY`` is set, DuckDuckGo otherwise. Both are wrapped so
a provider outage degrades to "no hits for this query" (recorded in ``errors``)
instead of failing the run — a brief with four of five batches is still worth
reading, and the gaps are explicit.
"""

from __future__ import annotations

import asyncio
import logging
import os
import re
from dataclasses import dataclass, field
from typing import Any, Awaitable, Callable, Protocol

__all__ = [
    "MAX_BATCH_QUERIES",
    "SearchBatch",
    "SearchFn",
    "SearchHit",
    "format_batches",
    "search_provider",
    "search_web",
    "search_web_batch",
]

logger = logging.getLogger("ascent.research.search")

#: One batch is one round trip in the pipeline's mental model; more than this
#: and a run's latency stops being bounded by the LLM.
MAX_BATCH_QUERIES = 8
SNIPPET_LIMIT = 500
TAVILY_TIMEOUT_S = 30.0


@dataclass(frozen=True)
class SearchHit:
    """One result, with the URL kept — that is the whole point of the port."""

    title: str
    url: str
    snippet: str = ""
    query: str = ""


@dataclass
class SearchBatch:
    """The hits for one batch of queries, plus whatever failed."""

    label: str
    queries: list[str] = field(default_factory=list)
    hits: list[SearchHit] = field(default_factory=list)
    errors: list[str] = field(default_factory=list)

    def urls(self) -> list[str]:
        seen: dict[str, None] = {}
        for hit in self.hits:
            if hit.url:
                seen.setdefault(hit.url, None)
        return list(seen)


class SearchFn(Protocol):
    """Injection seam: tests pass a function, production passes nothing."""

    def __call__(self, query: str, max_results: int) -> Awaitable[list[SearchHit]]: ...


def search_provider() -> str:
    return "tavily" if (os.environ.get("TAVILY_API_KEY") or "").strip() else "duckduckgo"


# ---------------------------------------------------------------------------
# Providers (blocking, run in a thread)
# ---------------------------------------------------------------------------


def _clean(text: Any, limit: int = SNIPPET_LIMIT) -> str:
    return re.sub(r"\s+", " ", str(text or "")).strip()[:limit]


def _hit(query: str, title: Any, url: Any, snippet: Any) -> SearchHit | None:
    href = _clean(url, 500)
    if not href.startswith(("http://", "https://")):
        return None
    return SearchHit(
        title=_clean(title, 200) or href,
        url=href,
        snippet=_clean(snippet),
        query=query,
    )


def _search_tavily_sync(query: str, max_results: int, api_key: str) -> list[SearchHit]:
    import httpx

    resp = httpx.post(
        "https://api.tavily.com/search",
        json={
            "api_key": api_key,
            "query": query,
            "max_results": max_results,
            "search_depth": "basic",
        },
        timeout=TAVILY_TIMEOUT_S,
    )
    resp.raise_for_status()
    rows = resp.json().get("results") or []
    hits = (_hit(query, r.get("title"), r.get("url"), r.get("content")) for r in rows)
    return [h for h in hits if h]


def _search_ddg_sync(query: str, max_results: int) -> list[SearchHit]:
    from ddgs import DDGS

    out: list[SearchHit] = []
    with DDGS() as ddgs:
        for row in ddgs.text(query, region="us-en", safesearch="off", max_results=max_results):
            hit = _hit(
                query,
                row.get("title"),
                row.get("href") or row.get("link"),
                row.get("body") or row.get("snippet"),
            )
            if hit:
                out.append(hit)
    return out


def _search_sync(query: str, max_results: int) -> list[SearchHit]:
    api_key = (os.environ.get("TAVILY_API_KEY") or "").strip()
    if api_key:
        return _search_tavily_sync(query, max_results, api_key)
    return _search_ddg_sync(query, max_results)


# ---------------------------------------------------------------------------
# Async surface
# ---------------------------------------------------------------------------


async def search_web(query: str, max_results: int = 6) -> list[SearchHit]:
    """One query. Raises whatever the provider raises — batches absorb that."""
    text = (query or "").strip()
    if not text:
        return []
    return await asyncio.to_thread(_search_sync, text, max_results)


async def search_web_batch(
    queries: list[str],
    *,
    label: str = "search",
    max_results: int = 5,
    search: SearchFn | None = None,
) -> SearchBatch:
    """Run several queries concurrently and collect deduplicated hits.

    Duplicates are dropped by URL: the same Reddit thread turns up under three
    queries, and quoting it three times would look like three sources.
    """
    picks: list[str] = []
    for raw in queries or []:
        text = str(raw).strip()
        if text and text not in picks:
            picks.append(text)
        if len(picks) >= MAX_BATCH_QUERIES:
            break

    batch = SearchBatch(label=label, queries=picks)
    if not picks:
        return batch

    runner: Callable[[str, int], Awaitable[list[SearchHit]]] = search or search_web
    outcomes = await asyncio.gather(
        *(runner(query, max_results) for query in picks), return_exceptions=True
    )
    seen: set[str] = set()
    for query, outcome in zip(picks, outcomes):
        if isinstance(outcome, BaseException):
            batch.errors.append(f"{query} — {type(outcome).__name__}: {outcome}")
            logger.info("[research] search failed %r (%s)", query, outcome)
            continue
        for hit in outcome:
            if hit.url in seen:
                continue
            seen.add(hit.url)
            batch.hits.append(hit)
    logger.info(
        "[research] batch=%s queries=%d hits=%d errors=%d",
        label,
        len(picks),
        len(batch.hits),
        len(batch.errors),
    )
    return batch


def format_batches(batches: list[SearchBatch]) -> str:
    """Render batches for the prompt, URL on its own line next to the snippet.

    The layout is chosen so a model cannot cite a source it did not see: the
    only URLs in the prompt are the ones attached to a result.
    """
    blocks: list[str] = []
    for batch in batches:
        lines = [f"## {batch.label} — 검색 {len(batch.queries)}건, 결과 {len(batch.hits)}건"]
        if not batch.hits:
            lines.append("(결과 없음)")
        for hit in batch.hits:
            lines.append(f"- {hit.title}")
            lines.append(f"  url: {hit.url}")
            if hit.snippet:
                lines.append(f"  {hit.snippet}")
        for error in batch.errors:
            lines.append(f"(검색 실패: {error})")
        blocks.append("\n".join(lines))
    return "\n\n".join(blocks)
