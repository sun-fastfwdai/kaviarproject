"""The pipeline — and, for v1, the agent itself.

``run_market_research(inp, llm)`` is the whole Market Research Analyst: there is
no chat loop, no ReAct, no debate. The reason is that the work has a fixed
shape. The analyst always reads the brand's pages, always asks the same market
questions, always asks compliance questions *after* the product class is known,
and always fills the same document. A loop would let a model reorder or skip
those steps, and skipping one is exactly what makes a brief unusable.

    fetch_brand ─┐
                 ├─ batch 1 (market)  ─→ classify ─→ batch 2 (competitors·VoC)
                 │                                 └─→ batch 3 (compliance)
                 └────────────────────────────────────────────→ LLM fill → sanitize

Batch 1 runs concurrently with the site fetch because it only needs the brand
name, which the URL already gives. Batches 2 and 3 cannot: one needs the job to
be done, the other needs the product class, and both come from reading the site.

The plugin tools wrap these same functions, so a Research specialist can later
drive the steps individually in a ReAct loop without this module changing.

A run takes 30-90 seconds, which is a long time to show a spinner, so the caller
may pass ``on_step`` and get each stage as it starts and finishes. The research
chat forwards those to the browser as ``research.step`` events.
"""

from __future__ import annotations

import asyncio
import logging
import os
import re
import time
from dataclasses import dataclass, field
from typing import Any, Callable, Optional

from ascent.agent.llm import AssistantMessage, CompletionOptions, LLMClient
from .brand import (
    BrandPages,
    FetchFailed,
    Page,
    _is_presence_url,
    brand_guess_from_url,
    fetch_brand,
    fetch_page,
)
from .channels import ChannelClient, apply_measured, format_measured, handles_from_urls
from .prompts import (
    SUBMIT_TOOL_NAME,
    build_repair_message,
    build_submit_tool,
    build_system_prompt,
    build_user_message,
)
from .queries import (
    CategoryHint,
    classify_site,
    competitor_seeds,
    competitor_voc_queries,
    compliance_queries,
    market_queries,
    presence_queries,
)
from .sanitize import sanitize_brief
from .schema import SCHEMA_VERSION, MarketResearchBrief
from .search import SearchBatch, SearchFn, format_batches, search_provider, search_web_batch
from .store import BriefStore

logger = logging.getLogger("ascent.research.run")

__all__ = [
    "MarketResearchInput",
    "MarketResearchResult",
    "ResearchError",
    "STEPS",
    "StepFn",
    "research_mode",
    "run_market_research",
]

#: ``(step, status, detail) -> None``. ``status`` is ``started`` | ``done`` |
#: ``failed``. Never raises into the run: a caller that cannot take a progress
#: line must not be able to kill the brief.
StepFn = Callable[[str, str, str], None]

#: The stages a caller can expect, in order. Named here so a UI can lay out the
#: log before the run starts rather than growing it line by line.
STEPS: tuple[str, ...] = ("fetch", "search_market", "classify", "search_rest", "synthesize", "save")

#: Synthesis is a parse of the material, not a creative turn: the same pages and
#: the same search results should produce the same brief.
SYNTHESIS_TEMPERATURE = 0.0

#: One repair turn, no more. Gate failures are almost always omissions (a
#: missing competitor kind, a blocker with no URL), which a model fixes when
#: told; a second failure means the material does not support the brief, and
#: retrying would only push it towards inventing the missing part.
MAX_ATTEMPTS = 2

#: Profile pages fetched after the presence search. Each one can fall through to
#: the reader proxy, so the cap is what keeps a run from growing a new minute.
CHANNEL_PAGE_LIMIT = 6


def research_mode() -> str:
    """``"mock"`` only when asked for explicitly.

    The web app gates itself (``MARKET_RESEARCH_MODE`` defaults to mock there,
    so a fresh clone never spends tokens). A call that has reached the service
    wants a real brief unless the operator said otherwise.
    """
    return "mock" if (os.environ.get("MARKET_RESEARCH_MODE") or "").strip().lower() == "mock" else "live"


class ResearchError(RuntimeError):
    """A run that produced no savable brief. ``code`` is stable for the HTTP layer."""

    def __init__(self, code: str, message: str, *, problems: Optional[list[str]] = None) -> None:
        super().__init__(message)
        self.code = code
        self.problems = problems or []


@dataclass
class MarketResearchInput:
    url: str
    #: Anything the operator knows that the site does not say. Optional, and
    #: never a substitute for evidence.
    notes: str = ""


@dataclass
class MarketResearchResult:
    """The brief plus enough bookkeeping to explain how it was made."""

    brief: MarketResearchBrief
    mode: str = "live"
    #: Gate complaints that survived the repair turn. Non-empty means the brief
    #: is shown but not saved.
    problems: list[str] = field(default_factory=list)
    pages_read: list[str] = field(default_factory=list)
    fetch_failures: list[str] = field(default_factory=list)
    searches: list[dict[str, Any]] = field(default_factory=list)
    hint: dict[str, Any] = field(default_factory=dict)
    provider: str = ""
    search_provider: str = ""
    attempts: int = 0
    duration_ms: int = 0
    brief_id: str = ""
    saved: bool = False


# ---------------------------------------------------------------------------
# Material extraction (deterministic — the model never picks the searches)
# ---------------------------------------------------------------------------

#: Sentences worth asking the FDA about. Same vocabulary sanitize checks for, so
#: a claim that will be demanded of the brief is also one we searched for.
_CLAIM_WORDS = re.compile(
    r"(whiten|brighten|anti[- ]?aging|wrinkle|acne|heal|cure|treat|repair|detox|"
    r"boost|immun|clinical|dermatologist|hypoallergenic|미백|주름|치료|개선|재생|"
    r"임상|피부과|저자극|면역|기능성)",
    re.IGNORECASE,
)

#: Ingredients that actually show up on the Prop 65 list or in cosmetic
#: restriction discussions. A short list on purpose: the point is to ask about
#: an ingredient the site names, not to audit a formulation.
_WATCHED_INGREDIENTS: tuple[tuple[str, str], ...] = (
    (r"titanium dioxide|이산화티타늄", "titanium dioxide"),
    (r"retinol|레티놀", "retinol"),
    (r"retinyl palmitate|레티닐팔미테이트", "retinyl palmitate"),
    (r"\btalc\b|탈크", "talc"),
    (r"cocamide dea", "cocamide DEA"),
    (r"aloe vera|알로에", "aloe vera extract"),
    (r"\bcaffeine\b|카페인", "caffeine"),
    (r"benzophenone|벤조페논", "benzophenone"),
    (r"ethanol|에탄올|알코올", "ethanol"),
    (r"niacinamide|나이아신아마이드", "niacinamide"),
)


def _claim_sentences(text: str, *, limit: int = 3) -> list[str]:
    """Site sentences that make a regulated-sounding promise."""
    out: list[str] = []
    for raw in re.split(r"[.!?\n·]|(?<=[다요])\s", text or ""):
        sentence = re.sub(r"\s+", " ", raw).strip()
        if 8 <= len(sentence) <= 120 and _CLAIM_WORDS.search(sentence):
            if sentence not in out:
                out.append(sentence)
        if len(out) >= limit:
            break
    return out


def _watched_ingredients(text: str, *, limit: int = 2) -> list[str]:
    found: list[str] = []
    for pattern, name in _WATCHED_INGREDIENTS:
        if re.search(pattern, text or "", re.IGNORECASE) and name not in found:
            found.append(name)
        if len(found) >= limit:
            break
    return found


def _batch_summary(batch: SearchBatch) -> dict[str, Any]:
    return {
        "label": batch.label,
        "queries": batch.queries,
        "hits": len(batch.hits),
        "errors": batch.errors,
    }


# ---------------------------------------------------------------------------
# The run
# ---------------------------------------------------------------------------


async def run_market_research(
    inp: MarketResearchInput,
    llm: Optional[LLMClient] = None,
    *,
    store: Optional[BriefStore] = None,
    transport: Any = None,
    search: Optional[SearchFn] = None,
    channel_client: Optional[ChannelClient] = None,
    mode: Optional[str] = None,
    on_step: Optional[StepFn] = None,
) -> MarketResearchResult:
    """Produce one brief for one brand URL.

    ``mode="mock"`` (or ``MARKET_RESEARCH_MODE=mock``) returns the fixture
    without touching the network or a model — the screen and the contract tests
    use it. ``transport`` and ``search`` are the injection seams for tests.
    ``on_step`` receives each stage as it happens (see :data:`STEPS`).

    Raises :class:`ResearchError` when there is no brief at all: the site could
    not be read, no LLM was configured, or the model never called the submit
    tool. A brief that exists but failed the gate is *returned* with
    ``problems`` set and is not saved — a flawed brief the operator can read
    beats a 502 that explains nothing.
    """
    step = _step_reporter(on_step)

    url = (inp.url or "").strip()
    if not url:
        raise ResearchError("URL_REQUIRED", "url is required")

    effective_mode = (mode or research_mode()).lower()
    if effective_mode == "mock":
        from .mock import mock_brief

        brief = mock_brief(url)
        outcome = MarketResearchResult(
            brief=brief,
            mode="mock",
            pages_read=list(brief.brand.pages),
            provider="mock (no LLM)",
            search_provider="mock",
            attempts=0,
            brief_id=_brief_id(brief),
        )
        # A mock brief is saved like any other: the screen re-reads by id and
        # the research chat looks its subject up the same way, so a mock
        # deployment has to behave like a live one past this point.
        if store is not None:
            outcome.brief_id = await store.save(brief)
            outcome.saved = True
        return outcome

    if llm is None:
        raise ResearchError("LLM_NOT_CONFIGURED", "no LLM is configured")

    started = time.monotonic()
    name_guess = brand_guess_from_url(url) or url

    # --- collect ---------------------------------------------------------
    step("fetch", "started", url)
    step("search_market", "started", "미국 시장·가격·유통")
    try:
        pages, batch1 = await asyncio.gather(
            _fetch_or_fail(url, transport=transport),
            search_web_batch(market_queries(name_guess), label="시장", search=search),
            return_exceptions=False,
        )
    except ResearchError as exc:
        step("fetch", "failed", str(exc))
        raise
    step("fetch", "done", f"{len(pages.urls())} pages")
    step("search_market", "done", f"{len(batch1.hits)} hits")

    site_text = pages.combined_text()
    root = pages.root
    step("classify", "started", "")
    hint = classify_site(
        site_text,
        title=root.title if root else "",
        description=root.description if root else "",
    )
    brand_name = pages.name_guess or name_guess
    step("classify", "done", f"{hint.product_class} · {hint.category or 'category unknown'}")

    step("search_rest", "started", "경쟁·VoC · compliance · 채널")
    batch2, batch3, batch4 = await asyncio.gather(
        search_web_batch(
            competitor_voc_queries(
                brand_name,
                category=hint.category,
                job=hint.job,
                competitors=competitor_seeds(hint.category, alcohol=hint.alcohol),
            ),
            label="경쟁·VoC",
            search=search,
        ),
        search_web_batch(
            compliance_queries(
                brand_name,
                product_class=hint.product_class,
                claims=_claim_sentences(site_text),
                ingredients=_watched_ingredients(site_text),
                alcohol=hint.alcohol,
            ),
            label="compliance",
            search=search,
        ),
        search_web_batch(presence_queries(brand_name), label="채널", search=search),
    )
    channel_urls = _channel_urls(pages, batch4)
    measured = await _measure_channels(channel_urls, channel_client)
    # TikHub covers Instagram and TikTok. Amazon is not on that API, so only
    # those store links are still read as pages.
    measured_platforms = {row["platform"] for row in measured}
    channel_pages = await _fetch_channels(
        [u for u in channel_urls if _page_worth_reading(u, measured_platforms)],
        pages,
        transport=transport,
    )
    batches = [batch1, batch2, batch3, batch4]
    step(
        "search_rest",
        "done",
        f"{len(batch2.hits) + len(batch3.hits) + len(batch4.hits)} hits"
        + (f" · TikHub {len(measured)}" if measured else "")
        + (f" · 채널 {len(channel_pages)}" if channel_pages else ""),
    )

    # --- synthesize ------------------------------------------------------
    user_message = build_user_message(
        url,
        brand_text=site_text,
        search_text=format_batches(batches),
        channel_text=_channel_text(channel_pages),
        measured_text=format_measured(measured),
        hint=hint,
        fetch_failures=pages.failures,
    )
    if inp.notes.strip():
        user_message += f"\n\n운영자 메모 (근거가 아니라 맥락): {inp.notes.strip()}"

    messages: list[dict[str, Any]] = [
        {"role": "system", "content": build_system_prompt(hint)},
        {"role": "user", "content": user_message},
    ]
    tool = build_submit_tool()

    problems: list[str] = []
    brief: MarketResearchBrief | None = None
    attempts = 0
    step("synthesize", "started", "")
    for attempt in range(1, MAX_ATTEMPTS + 1):
        attempts = attempt
        try:
            assistant = await _complete(llm, messages, tool)
            raw = _submission(assistant)
        except ResearchError as exc:
            step("synthesize", "failed", str(exc))
            raise
        result = sanitize_brief(
            _with_server_fields(apply_measured(raw, measured), url=url, pages=pages)
        )
        problems = result.problems
        if result.brief is not None:
            brief = result.brief
        if result.ok:
            break
        if attempt < MAX_ATTEMPTS:
            logger.info("[research] repair turn for %s — %s", url, problems[:3])
            step("synthesize", "started", f"고쳐 쓰는 중 — {len(problems)} problems")
            messages.append(assistant.to_message())
            messages.append({"role": "user", "content": build_repair_message(problems)})

    if brief is None:
        step("synthesize", "failed", "the brief did not match the schema")
        raise ResearchError(
            "BRIEF_INVALID",
            "the model's brief did not match the schema",
            problems=problems,
        )
    step(
        "synthesize",
        "done",
        f"경쟁 {len(brief.competitors)} · 고객군 {len(brief.segments)}"
        + (f" · problems {len(problems)}" if problems else ""),
    )

    outcome = MarketResearchResult(
        brief=brief,
        mode="live",
        problems=problems,
        pages_read=pages.urls(),
        fetch_failures=pages.failures,
        searches=[_batch_summary(b) for b in batches],
        hint={
            "category": hint.category,
            "product_class": hint.product_class,
            "job": hint.job,
            "alcohol": hint.alcohol,
        },
        provider=getattr(llm, "provider_info", ""),
        search_provider=search_provider() if search is None else "injected",
        attempts=attempts,
        duration_ms=int((time.monotonic() - started) * 1000),
        brief_id=_brief_id(brief),
    )

    # Only a brief that passed the gate is persisted. A flawed one is still
    # returned, so the operator sees what went wrong instead of nothing.
    if store is not None and not problems:
        step("save", "started", "")
        outcome.brief_id = await store.save(brief)
        outcome.saved = True
        step("save", "done", outcome.brief_id)
    elif problems:
        step("save", "failed", "did not pass validation — not saved")

    logger.info(
        "[research] %s · class=%s · 경쟁 %d · 고객군 %d · blocker %d · problems %d · %dms",
        brand_name,
        brief.compliance.product_class,
        len(brief.competitors),
        len(brief.segments),
        len([b for b in brief.compliance.blockers if b.severity == "blocker"]),
        len(problems),
        outcome.duration_ms,
    )
    return outcome


# ---------------------------------------------------------------------------
# Internals
# ---------------------------------------------------------------------------


def _step_reporter(on_step: Optional[StepFn]) -> StepFn:
    """``on_step``, made safe to call from anywhere in the run.

    A progress line is a courtesy to whoever is watching. If their callback
    raises — a closed stream, a full queue — the brief still gets made.
    """
    if on_step is None:
        return lambda _step, _status, _detail="": None

    def report(step: str, status: str, detail: str = "") -> None:
        try:
            on_step(step, status, detail)
        except Exception:  # noqa: BLE001 - never let a watcher kill the run
            logger.debug("[research] on_step(%s, %s) raised", step, status, exc_info=True)

    return report


def _channel_urls(pages: BrandPages, batch: SearchBatch) -> list[str]:
    """Footer links first, then presence-host hits. Anything else is an article."""
    seen: dict[str, None] = {}
    already = set(pages.urls())
    for candidate in pages.social_links() + [hit.url for hit in batch.hits]:
        if not candidate or candidate in already or not _is_presence_url(candidate):
            continue
        seen.setdefault(candidate, None)
        if len(seen) >= CHANNEL_PAGE_LIMIT:
            break
    return list(seen)


def _page_worth_reading(url: str, measured: set[str]) -> bool:
    """Skip a profile TikHub already measured. Amazon stays a page."""
    lowered = url.lower()
    if "instagram.com" in lowered and "instagram" in measured:
        return False
    if "tiktok.com" in lowered and "tiktok" in measured:
        return False
    return True


async def _measure_channels(
    urls: list[str], client: Optional[ChannelClient]
) -> list[dict[str, Any]]:
    """TikHub rows for the handles we found. No key, no handles: nothing.

    A missing key is not a failed run. The page text is still in the prompt
    and the model records ``unknown`` rather than a made-up count.
    """
    lookup = client if client is not None else ChannelClient.from_env()
    if lookup is None or not (handles_needed(urls)):
        return []
    try:
        return await lookup.measure(urls)
    except Exception:  # noqa: BLE001 - a paid API miss must not kill the brief
        logger.warning("[research] TikHub channel check failed", exc_info=True)
        return []


def handles_needed(urls: list[str]) -> bool:
    grouped = handles_from_urls(urls)
    return bool(grouped["instagram"] or grouped["tiktok"])


async def _fetch_channels(
    targets: list[str], pages: BrandPages, *, transport: Any = None
) -> list[Page]:
    """Read the profile and store pages. A miss is recorded, never fatal.

    Instagram often refuses a plain client. The brief still has to say
    ``unknown`` rather than invent ``none``, and it can only do that if the
    failure is in the material.
    """
    if not targets:
        return []
    fetched = await asyncio.gather(
        *(fetch_page(target, transport=transport) for target in targets),
        return_exceptions=True,
    )
    read: list[Page] = []
    for target, outcome in zip(targets, fetched):
        if isinstance(outcome, Page):
            read.append(outcome)
        else:
            reason = getattr(outcome, "reason", None) or type(outcome).__name__
            pages.failures.append(f"{target} — {reason}")
            logger.info("[research] channel unread %s (%s)", target, reason)
    return read


def _channel_text(pages: list[Page]) -> str:
    blocks: list[str] = []
    for page in pages:
        head = f"--- {page.url}"
        if page.title:
            head += f" · {page.title}"
        blocks.append(f"{head}\n{page.text}")
    return "\n\n".join(blocks)


async def _fetch_or_fail(url: str, *, transport: Any = None) -> BrandPages:
    """The site is not optional: with no primary source the brief would be
    search snippets about a brand nobody read."""
    try:
        return await fetch_brand(url, transport=transport)
    except FetchFailed as exc:
        raise ResearchError("SITE_UNREADABLE", f"브랜드 사이트를 읽지 못했습니다: {exc.reason}") from exc
    except Exception as exc:  # noqa: BLE001 - never surface a transport exception
        logger.warning("[research] fetch failed %s (%s)", url, type(exc).__name__)
        raise ResearchError("SITE_UNREADABLE", "브랜드 사이트를 읽지 못했습니다") from exc


async def _complete(
    llm: LLMClient, messages: list[dict[str, Any]], tool: dict[str, Any]
) -> AssistantMessage:
    try:
        return await llm.complete(
            messages,
            [tool],
            options=CompletionOptions(
                temperature=SYNTHESIS_TEMPERATURE, force_tool=SUBMIT_TOOL_NAME
            ),
        )
    except TimeoutError as exc:
        raise ResearchError("PROVIDER_TIMEOUT", "the model did not respond in time") from exc
    except Exception as exc:  # noqa: BLE001 - never surface a provider exception
        logger.warning("[research] provider error: %s", type(exc).__name__)
        raise ResearchError("PROVIDER_ERROR", "the model could not be reached") from exc


def _submission(assistant: AssistantMessage) -> dict[str, Any]:
    """The submit call's arguments. Prose is not a brief, however good it reads."""
    calls = [c for c in assistant.tool_calls if c.name == SUBMIT_TOOL_NAME]
    if not calls:
        raise ResearchError(
            "NO_SUBMISSION", f"the model replied without calling {SUBMIT_TOOL_NAME}"
        )
    args = calls[-1].arguments
    if not isinstance(args, dict):
        raise ResearchError("NO_SUBMISSION", "the submission was not an object")
    return args


def _with_server_fields(
    raw: dict[str, Any], *, url: str, pages: BrandPages
) -> dict[str, Any]:
    """Overwrite the fields the run knows better than the model.

    ``brand.pages`` is the list of pages actually fetched — a model listing a
    page it was never given would put an unread URL in the citation trail.
    """
    out = dict(raw)
    out["url"] = url
    out["schema_version"] = SCHEMA_VERSION
    out.pop("generated_at", None)
    brand = out.get("brand")
    if isinstance(brand, dict):
        out["brand"] = {**brand, "pages": pages.urls()}
    return out


def _brief_id(brief: MarketResearchBrief) -> str:
    from .store import brief_id_for

    try:
        return brief_id_for(brief.url or brief.brand.name)
    except ValueError:
        return ""
