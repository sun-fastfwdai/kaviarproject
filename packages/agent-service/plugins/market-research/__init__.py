"""market-research plugin — the research library, exposed as small tools.

Nothing is implemented here. Every handler is a thin wrapper over the
``research/`` package in this plugin. A brief produced through the tools is
the same object the sanitize gate would accept from any other caller,
because there is one implementation.

The toolset has two layers:

* ``market_research_run`` — the whole pipeline in one call. Kept for Kay (CM)
  and the HTTP form; the research profile no longer gets it.
* 27 ``research_*`` tools — the same pipeline, one decision per call, for the
  research agent. Five collection primitives the code answers (fetch, search,
  classify, query catalog, TikHub channel check), seventeen recording tools the model answers and the
  tool validates **at write time** (:func:`research.sanitize.check_row`),
  and five gate/read tools. The draft lives in
  :class:`research.draft.DraftStore`, keyed by session — recording tools
  take only their own fields, never a draft id.

Order is enforced by the tools, not the prompt: ``research_queries`` needs the
classification's answers, ``research_add_angle`` refuses a segment that does not
exist, ``research_commit`` refuses a brief missing the three competitor kinds.
A model that skips a step gets a refusal naming what is missing, plus the
current state, so it can fix itself.

Every write emits a ``research.draft`` event carrying the changed section only,
so the ``/research`` screen fills in as the brief is written; ``research_commit``
(and ``market_research_run``) emit ``research.brief`` when a brief lands.
"""

from __future__ import annotations

import asyncio
import json
import logging
from typing import Any, Callable, Dict, Optional

from .research import (
    MarketResearchInput,
    ResearchError,
    brief_id_for,
    classify_site,
    competitor_seeds,
    competitor_voc_queries,
    compliance_queries,
    market_queries,
    presence_queries,
    research_mode,
    run_market_research,
)
from .research.brand import FetchFailed, fetch_page, pick_links
from .research.channels import ChannelClient, amazon_urls
from .research.draft import Draft, DraftStore, default_draft_store, progress
from .research.sanitize import check_row
from .research.search import search_web_batch
from .research.store import (
    FileBriefStore,
    default_store,
    host_slug_for,
    host_slug_of_id,
    looks_like_brief_id,
)

logger = logging.getLogger("ascent.plugins.market_research")

TOOLSET = "market_research"

_QUERY_KINDS = ("market", "competitors_voc", "compliance", "presence", "competitor_seeds")

_BRIEF_SECTIONS = (
    "summary",
    "headline",
    "brand",
    "us_position",
    "presence",
    "competitors",
    "segments",
    "compliance",
    "angles",
    "voc",
    "sources",
    "gaps",
)

#: What each pipeline stage is called in the chat's log, in Korean.
_STEP_LABELS = {
    "fetch": "사이트 읽기",
    "search_market": "미국 시장 검색",
    "classify": "제품 분류",
    "search_rest": "경쟁·VoC·compliance 검색",
    "synthesize": "브리프 작성",
    "save": "저장",
}

_STATUS_MARKS = {"started": "┊", "done": "✓", "failed": "✗"}


def _dump(payload: Dict[str, Any]) -> str:
    return json.dumps(payload, ensure_ascii=False, default=str)


def _emit(ctx: Any, event: Dict[str, Any]) -> None:
    """Progress event, if anyone is watching this turn."""
    if ctx is None:
        return
    try:
        from ascent.agent.tool_executor import emit_event

        emit_event(ctx, event)
    except Exception:  # noqa: BLE001 - progress is cosmetic, never a failed tool
        logger.debug("[research] could not emit %s", event.get("type"), exc_info=True)


def _step_emitter(ctx: Any):
    """A :data:`research.run.StepFn` that writes to the chat's stream."""

    def on_step(step: str, status: str, detail: str = "") -> None:
        label = _STEP_LABELS.get(step, step)
        mark = _STATUS_MARKS.get(status, "┊")
        _emit(
            ctx,
            {
                "type": "research.step",
                "step": step,
                "status": status,
                "detail": detail,
                "line": f"{mark} {label}{f' — {detail}' if detail else ''}",
            },
        )

    return on_step


_store: Optional[FileBriefStore] = None
_drafts: Optional[DraftStore] = None


def _brief_store() -> FileBriefStore:
    global _store
    if _store is None:
        _store = default_store()
    return _store


def _draft_store() -> DraftStore:
    global _drafts
    if _drafts is None:
        _drafts = default_draft_store()
    return _drafts


def _session(kw: Dict[str, Any]) -> str:
    ctx = kw.get("ctx")
    return str(getattr(ctx, "session_key", "") or "")


# ---------------------------------------------------------------------------
# Whose briefs a turn may read
# ---------------------------------------------------------------------------
#
# The store is one flat directory shared by every brand, so a read that names
# no owner can hand back somebody else's research. That is not hypothetical:
# a campaign for one brand was written off another brand's brief, product line
# and all, because a miss answered with the whole directory and an invitation
# to pick from it.
#
# A brief belongs to the site it was built from, and a chat knows which site it
# is about, so the host is the check. It is carried in the first half of the
# brief id, which means no file has to be opened to apply it.
#
# Scoping by host rather than by the exact id also repairs the miss that caused
# the incident. `brief_id_for` hashes the full path, so research committed from
# `brand.com/collections/x` is stored under an id that a lookup from the
# brand's own homepage can never derive. Same host, same brand — so the brief
# is reachable again instead of stranded.


async def _turn_hosts(kw: Dict[str, Any]) -> Optional[set[str]]:
    """Host slugs whose briefs this turn may read, or None when unscoped.

    Research and marketing chats are bound to one brief (``thread_role:
    brief``), so their own host is the whole answer and no database is needed.
    A campaign chat is bound to a campaign, which reaches the brand's site and
    the product page the brief would have been built from.

    None means no binding at all — a direct call from a test or an eval, where
    there is no owner to check against and nothing to protect.
    """
    ctx = kw.get("ctx")
    if ctx is None:
        return None

    thread = str(getattr(ctx, "thread_id", "") or "").strip()
    if looks_like_brief_id(thread):
        return {host_slug_of_id(thread)}

    campaign_id = str(getattr(ctx, "campaign_id", "") or kw.get("campaign_id") or "").strip()
    if not campaign_id:
        return None
    try:
        pool = getattr(getattr(ctx, "store", None), "pool", None)
    except Exception:  # noqa: BLE001 - store exists but is not connected
        pool = None
    if pool is None:
        return None
    try:
        return await _campaign_hosts(pool, campaign_id)
    except Exception:  # noqa: BLE001 - a scope we cannot read is not a scope
        logger.warning("[research] brand scope read failed for %s", campaign_id, exc_info=True)
        return None


async def _campaign_hosts(pool: Any, campaign_id: str) -> Optional[set[str]]:
    """The brand's own site, plus the product page named on its brief."""
    from ascent.context import ContextScope, load_brand, load_campaign_snapshot

    scope = ContextScope(campaign_id=campaign_id)
    brand_res, campaign_res = await asyncio.gather(
        load_brand(pool, scope),
        load_campaign_snapshot(pool, scope),
        return_exceptions=False,
    )
    urls: list[str] = []
    if brand_res.is_ok and brand_res.data.website:
        urls.append(brand_res.data.website)
    if campaign_res.is_ok:
        intake = campaign_res.data.brief_intake
        fields = intake.get("fields") if isinstance(intake, dict) else None
        product_url = fields.get("product_url") if isinstance(fields, dict) else None
        if isinstance(product_url, str) and product_url.strip():
            urls.append(product_url)

    hosts: set[str] = set()
    for url in urls:
        try:
            hosts.add(host_slug_for(url))
        except ValueError:
            continue
    # An empty set would hide every brief. A brand with no site recorded is
    # unscoped, not a brand that owns nothing.
    return hosts or None


def _theirs(brief_ids: list[str], hosts: Optional[set[str]]) -> list[str]:
    if hosts is None:
        return list(brief_ids)
    return [brief_id for brief_id in brief_ids if host_slug_of_id(brief_id) in hosts]


def _same_host(wanted: str, ours: list[str]) -> Optional[str]:
    """This brand's brief on the site the caller asked about, if there is one.

    A lookup derived from the brand's homepage cannot produce the id of a brief
    committed from a collection or product page, because the hash covers the
    path. One brief on that host is not a guess — it is the brief being asked
    for. Two or more is a real choice, so it is left to the caller, which gets
    both in `saved`.
    """
    host = host_slug_of_id(wanted)
    matches = [brief_id for brief_id in ours if host_slug_of_id(brief_id) == host]
    return matches[0] if len(matches) == 1 else None


def _llm():
    """Build the configured client on demand.

    A plugin context carries no LLM, and constructing one at import time would
    make loading the plugin fail on a deployment with no model configured — the
    read-only tools work fine without one.
    """
    from ascent.agent.llm import make_llm
    from ascent.config import Config

    return make_llm(Config.from_env())


# ---------------------------------------------------------------------------
# Schema helpers — 26 hand-built dicts would drown the actual decisions
# ---------------------------------------------------------------------------


def _schema(
    name: str,
    description: str,
    properties: Dict[str, Any] | None = None,
    required: tuple[str, ...] = (),
) -> Dict[str, Any]:
    return {
        "name": name,
        "description": description,
        "parameters": {
            "type": "object",
            "properties": properties or {},
            "required": list(required),
        },
    }


def _s(description: str, **extra: Any) -> Dict[str, Any]:
    return {"type": "string", "description": description, **extra}


def _arr(description: str) -> Dict[str, Any]:
    return {"type": "array", "items": {"type": "string"}, "description": description}


# ---------------------------------------------------------------------------
# Legacy: the whole pipeline as one call (Kay / HTTP form)
# ---------------------------------------------------------------------------

RUN_SCHEMA = _schema(
    "market_research_run",
    (
        "Produce the full US market brief for one brand URL in a single call: "
        "brand, US shelf position and price band, competitors in three required "
        "kinds, three customer segments, US sales-readiness compliance, English "
        "angles and real customer quotes. Reads the site, runs the fixed search "
        "batches and returns a cited brief. Takes 30-90s. Not legal advice."
    ),
    {
        "url": _s("The brand's website. Required."),
        "notes": _s("Context the site does not state. Never used as evidence."),
        "mode": _s(
            "mock returns the fixture brief without network or model use.",
            enum=["live", "mock"],
        ),
    },
    required=("url",),
)


async def handle_run(args: Dict[str, Any], **_kw: Any) -> str:
    ctx = _kw.get("ctx")
    url = str(args.get("url") or "").strip()
    if not url:
        return _dump({"error": "`url` is required."})

    requested = str(args.get("mode") or "").strip().lower()
    mode = "mock" if requested == "mock" else research_mode()
    llm = None
    if mode != "mock":
        try:
            llm = _llm()
        except Exception as exc:  # noqa: BLE001 - no model configured is not a crash
            return _dump(
                {
                    "error": "llm_not_configured",
                    "reason": str(exc),
                    "next_step": (
                        "Tell the user market research needs a model configured, or "
                        "re-run with mode='mock' to show the example brief."
                    ),
                }
            )

    try:
        result = await run_market_research(
            MarketResearchInput(url=url, notes=str(args.get("notes") or "")),
            llm,
            store=_brief_store(),
            mode=mode,
            on_step=_step_emitter(ctx),
        )
    except ResearchError as exc:
        return _dump(
            {
                "error": exc.code.lower(),
                "reason": str(exc),
                "problems": exc.problems,
                "next_step": (
                    "Say in one line what could not be done and why. Do not invent "
                    "the brief's contents, and do not retry the same URL this turn."
                ),
            }
        )

    # The screen is looking at this brand: tell it the brief changed so it can
    # refetch, rather than waiting for the reply and hoping the user reloads.
    _emit(
        ctx,
        {
            "type": "research.brief",
            "briefId": result.brief_id,
            "saved": result.saved,
            "url": url,
            "headline": result.brief.headline,
        },
    )

    payload: Dict[str, Any] = {
        "brief_id": result.brief_id,
        "mode": result.mode,
        "saved": result.saved,
        "summary": result.brief.summary(),
        "brief": result.brief.model_dump(mode="json"),
    }
    if result.problems:
        payload["problems"] = result.problems
        payload["next_step"] = (
            "This brief did not pass validation, so it was not saved. Tell the user "
            "which parts are missing (the problems list) before using it."
        )
    else:
        payload["next_step"] = (
            "Lead with `summary.headline`. Then the blockers, if any — those decide "
            "whether anything else matters. Never restate the whole brief in chat; "
            "point at the /research screen. Repeat that compliance is not legal advice "
            "when you mention it."
        )
    return _dump(payload)


# ---------------------------------------------------------------------------
# Collection primitives — the code answers these (5)
# ---------------------------------------------------------------------------

CHECK_PRESENCE_SCHEMA = _schema(
    "research_check_presence",
    (
        "Look up Instagram and TikTok accounts through TikHub and return one "
        "measured row per platform: followers, post count, last post date, and "
        "status (active = a post within 90 days, dormant = the account exists "
        "but has stopped, none = no such account, unknown = the account is "
        "private or the posts could not be dated). Pass profile URLs from "
        "social_links and from search hits. Copy status, handle, url, followers, "
        "items and last_activity into research_add_presence without changing the "
        "numbers. Write `note` yourself: a short Korean analysis of what that "
        "activity means for a US launch, not the measurement stamp. Amazon is not a "
        "TikHub platform — those URLs come back in `amazon` for research_fetch_page."
    ),
    {"urls": _arr("Profile or store URLs. Required.")},
    required=("urls",),
)


async def handle_check_presence(args: Dict[str, Any], **_kw: Any) -> str:
    raw = args.get("urls")
    urls = [str(u) for u in raw if str(u).strip()] if isinstance(raw, list) else []
    if not urls:
        return _dump({"error": "`urls` must be a non-empty array of profile URLs."})
    client = ChannelClient.from_env()
    if client is None:
        return _dump(
            {
                "error": "tikhub_not_configured",
                "amazon": amazon_urls(urls),
                "next_step": (
                    "TIKHUB_API_KEY is not set, so Instagram and TikTok counts "
                    "cannot be measured. Fetch the profile pages and record "
                    "unknown where the page does not show a number. Do not write none."
                ),
            }
        )
    try:
        rows = await client.measure(urls)
    except Exception as exc:  # noqa: BLE001 - the tool reports the miss, the brief continues
        logger.warning("[research] TikHub check failed: %s", type(exc).__name__)
        return _dump(
            {
                "error": "tikhub_failed",
                "amazon": amazon_urls(urls),
                "next_step": (
                    "The profile API failed. Record instagram and tiktok as "
                    "unknown, not none, and still fetch the Amazon URLs."
                ),
            }
        )
    return _dump(
        {
            "rows": rows,
            "amazon": amazon_urls(urls),
            "next_step": (
                "Copy status, handle, url, followers, items and last_activity into "
                "research_add_presence. Do not recompute them. Write note as a "
                "Korean analysis of what the activity means for a US launch — do "
                "not paste the measurement note. Fetch each URL in `amazon` and "
                "record that row from the page, with the same kind of analysis."
            ),
        }
    )

FETCH_PAGE_SCHEMA = _schema(
    "research_fetch_page",
    (
        "Read one page and return its text, title, description and the internal "
        "links most worth a second fetch (PDP, about, ingredients — scored, best "
        "first). Falls back to a reader proxy when the site blocks plain clients. "
        "Writes nothing. Fetch the landing page first, then 2-3 of the "
        "suggested links; prices and claims must be quoted as printed. "
        "`social_links` are the Instagram, TikTok, YouTube and Amazon URLs "
        "on the page — the presence section starts from those."
    ),
    {"url": _s("The page to read. Required.")},
    required=("url",),
)


async def handle_fetch_page(args: Dict[str, Any], **_kw: Any) -> str:
    url = str(args.get("url") or "").strip()
    if not url:
        return _dump({"error": "`url` is required."})
    try:
        page = await fetch_page(url)
    except FetchFailed as exc:
        return _dump(
            {
                "error": "fetch_failed",
                "url": url,
                "reason": exc.reason,
                "next_step": (
                    "The page could not be read. Do not retry the same URL this "
                    "turn. Infer the brand from the host and continue with "
                    "research_search. Do not ask the user which product is the hero."
                ),
            }
        )
    return _dump(
        {
            "url": page.url,
            "title": page.title,
            "description": page.description,
            "site_name": page.site_name,
            "via_reader": page.via_reader,
            "text": page.text,
            "suggested_links": pick_links(page),
            "social_links": page.social_links,
            "next_step": (
                "Read `text` for prices, claims, tone and hero products. "
                "`suggested_links` are the internal pages most likely to carry "
                "the price, the ingredients and the story. `social_links` are "
                "Instagram, TikTok, YouTube and Amazon URLs from the page — "
                "pass them to research_check_presence, then record each row with "
                "research_add_presence. Amazon URLs are not on TikHub — fetch those."
            ),
        }
    )


SEARCH_SCHEMA = _schema(
    "research_search",
    (
        "Run up to 8 web search queries in parallel and return deduplicated hits "
        "with their URLs, plus the queries that failed. Pass the whole batch from "
        "research_queries in one call — do not search one query at a time. Cite "
        "only URLs that appear in hits: a statistic that is not in a snippet does "
        "not exist for this brief."
    ),
    {
        "queries": _arr("Search queries, run concurrently. Required."),
        "max_results": {
            "type": "integer",
            "description": "Results per query (1-8, default 5).",
        },
    },
    required=("queries",),
)


async def handle_search(args: Dict[str, Any], **_kw: Any) -> str:
    raw = args.get("queries")
    queries = [str(q) for q in raw if str(q).strip()] if isinstance(raw, list) else []
    if not queries:
        return _dump({"error": "`queries` must be a non-empty array of strings."})
    raw_max = args.get("max_results")
    max_results = max(1, min(8, raw_max)) if isinstance(raw_max, int) else 5

    result = await search_web_batch(queries, label="research", max_results=max_results)
    return _dump(
        {
            "queries": result.queries,
            "hits": [
                {"title": h.title, "url": h.url, "snippet": h.snippet, "query": h.query}
                for h in result.hits
            ],
            "errors": result.errors,
            "next_step": (
                "Cite only URLs that appear in `hits`. Record what you learned "
                "with the research_set_* / research_add_* tools before moving on."
            ),
        }
    )


CLASSIFY_SCHEMA = _schema(
    "research_classify",
    (
        "Keyword-classify site text into category, FDA product class, the "
        "job-to-be-done and an alcohol flag. Deterministic — same text, same "
        "answer. This hint keys the query catalog; you still own the final "
        "product_class in the brief and may disagree after reading the claims "
        "and ingredients."
    ),
    {
        "text": _s("Site text to classify (landing + followed pages). Required."),
        "title": _s("Page title, if you have it."),
        "description": _s("Meta description, if you have it."),
    },
    required=("text",),
)


async def handle_classify(args: Dict[str, Any], **_kw: Any) -> str:
    text = str(args.get("text") or "")
    if not text.strip():
        return _dump({"error": "`text` is required."})
    hint = classify_site(
        text,
        title=str(args.get("title") or ""),
        description=str(args.get("description") or ""),
    )
    return _dump(
        {
            "category": hint.category,
            "product_class": hint.product_class,
            "job": hint.job,
            "alcohol": hint.alcohol,
            "next_step": (
                "Use category/job for research_queries('competitors_voc') and "
                "product_class for research_queries('compliance'). If the site's "
                "claims contradict this guess, trust the claims."
            ),
        }
    )


QUERIES_SCHEMA = _schema(
    "research_queries",
    (
        "The fixed search query catalog — the questions live in code so the same "
        "brand gets the same brief twice. kind='market' needs only the brand; "
        "'competitors_voc' needs category/job from research_classify; "
        "'compliance' needs product_class plus the site's claims and key "
        "ingredients; 'presence' is the Instagram, TikTok and Amazon lookup "
        "and needs only the brand; 'competitor_seeds' returns the K-brand names to "
        "price-check for a category. Run the returned queries with "
        "research_search."
    ),
    {
        "kind": _s("Which batch of the catalog.", enum=list(_QUERY_KINDS)),
        "brand": _s("Brand name. Required for market/competitors_voc/compliance."),
        "category": _s("Product category, e.g. 'serum'."),
        "job": _s("The job to be done in plain words, e.g. 'daily sunscreen'."),
        "product_class": _s(
            "For compliance — which rules to ask about.",
            enum=["cosmetic", "drug", "food", "dietary_supplement", "general_consumer", "unknown"],
        ),
        "claims": _arr("Site sentences to check against FDA/FTC rules (compliance)."),
        "ingredients": _arr("Key ingredients for Prop 65 lookups (compliance)."),
        "alcohol": {"type": "boolean", "description": "Alcohol product — adds TTB questions."},
    },
    required=("kind",),
)


async def handle_queries(args: Dict[str, Any], **_kw: Any) -> str:
    kind = str(args.get("kind") or "").strip().lower()
    if kind not in _QUERY_KINDS:
        return _dump({"error": f"`kind` must be one of {', '.join(_QUERY_KINDS)}."})

    brand = str(args.get("brand") or "").strip()
    category = str(args.get("category") or "")
    alcohol = bool(args.get("alcohol"))

    if kind == "competitor_seeds":
        seeds = competitor_seeds(category, alcohol=alcohol)
        return _dump(
            {
                "kind": kind,
                "seeds": list(seeds),
                "next_step": (
                    "These are candidates to price-check, not findings — nothing "
                    "reaches the brief unless a search result confirms it."
                ),
            }
        )

    if not brand:
        return _dump({"error": "`brand` is required for this kind."})

    seeds: tuple[str, ...] = ()
    if kind == "market":
        queries = market_queries(brand, category)
    elif kind == "presence":
        queries = presence_queries(brand)
    elif kind == "competitors_voc":
        seeds = competitor_seeds(category, alcohol=alcohol)
        queries = competitor_voc_queries(
            brand,
            category=category,
            job=str(args.get("job") or ""),
            competitors=seeds,
        )
    else:
        raw_claims = args.get("claims")
        claims = (
            [str(c) for c in raw_claims if str(c).strip()] if isinstance(raw_claims, list) else []
        )
        raw_ingredients = args.get("ingredients")
        ingredients = (
            [str(i) for i in raw_ingredients if str(i).strip()]
            if isinstance(raw_ingredients, list)
            else []
        )
        queries = compliance_queries(
            brand,
            product_class=str(args.get("product_class") or "unknown"),
            claims=claims,
            ingredients=ingredients,
            alcohol=alcohol,
        )
    return _dump(
        {
            "kind": kind,
            "queries": queries,
            "seeds": list(seeds),
            "next_step": "Run these with research_search (one call, whole array).",
        }
    )


# ---------------------------------------------------------------------------
# Draft plumbing shared by the recording tools
# ---------------------------------------------------------------------------


def _section_value(brief: Dict[str, Any], section: str) -> Any:
    """The section's current value in the shape the screen merges."""
    compliance = brief.get("compliance") or {}
    if section == "product_class":
        return {
            "product_class": compliance.get("product_class"),
            "why": compliance.get("product_class_why"),
        }
    if section in ("prop65", "ftc", "claims", "blockers", "labeling"):
        return compliance.get(section)
    return brief.get(section)


def _draft_progress(draft: Draft):
    """Progress the gate will actually enforce for this draft."""
    return progress(draft.brief, require_presence=not draft.from_saved)


def _emit_draft(ctx: Any, draft: Draft, section: str) -> None:
    prog = _draft_progress(draft)
    _emit(
        ctx,
        {
            "type": "research.draft",
            "section": section,
            "value": _section_value(draft.brief, section),
            "url": draft.url,
            "filled": prog.filled,
            "total": prog.total,
            "line": prog.line,
        },
    )


def _reject_state(section: str, draft: Draft) -> Dict[str, Any]:
    """What the agent needs to fix its own call — current names, not the essay."""
    brief = draft.brief
    if section in ("angles", "segments"):
        return {
            "segments": [
                {"name": s.get("name", ""), "situation": s.get("situation", "")}
                for s in brief.get("segments") or []
            ]
        }
    if section == "competitors":
        return {
            "competitors": [
                {"kind": c.get("kind", ""), "name": c.get("name", "")}
                for c in brief.get("competitors") or []
            ]
        }
    if section == "claims":
        claims = (brief.get("compliance") or {}).get("claims") or []
        return {"claims": [c.get("site_phrase", "") for c in claims]}
    return {}


_NO_DRAFT = {
    "error": "no_draft",
    "next_step": "No draft is open for this session — call research_draft_open(url) first.",
}


def _write_handler(
    section: str,
    mode: str,
    to_row: Callable[[Dict[str, Any]], Any] = lambda args: dict(args),
):
    """One recording tool: check the row against the draft, write it, emit."""

    async def handler(args: Dict[str, Any], **kw: Any) -> str:
        ctx = kw.get("ctx")
        session = _session(kw)
        if not session:
            return _dump({"error": "no_session"})
        draft = await _draft_store().get(session)
        if draft is None:
            return _dump(_NO_DRAFT)

        result = check_row(section, to_row(args), draft.brief)
        if not result.ok:
            return _dump(
                {
                    "error": "rejected",
                    "problems": result.problems,
                    **_reject_state(section, draft),
                    "next_step": "Fix the arguments and call again — do not drop the row.",
                }
            )

        if mode == "set":
            draft = await _draft_store().set_section(session, section, result.value)
            replaced = False
        else:
            draft, replaced = await _draft_store().add_row(session, section, result.value)
        _emit_draft(ctx, draft, section)

        prog = _draft_progress(draft)
        payload: Dict[str, Any] = {
            "ok": True,
            "section": section,
            "progress": prog.line,
        }
        if replaced:
            payload["replaced"] = True
        return _dump(payload)

    return handler


# ---------------------------------------------------------------------------
# Draft open (1)
# ---------------------------------------------------------------------------

DRAFT_OPEN_SCHEMA = _schema(
    "research_draft_open",
    (
        "Open this session's draft brief for one brand URL. If a brief is "
        "already saved for the same URL it is loaded as the draft — that is how "
        "you edit a single row of an existing brief. Every research_set_* / "
        "research_add_* call writes into this draft; research_commit promotes it "
        "to a saved brief."
    ),
    {"url": _s("The brand URL the brief is about. Required.")},
    required=("url",),
)


async def handle_draft_open(args: Dict[str, Any], **kw: Any) -> str:
    ctx = kw.get("ctx")
    session = _session(kw)
    if not session:
        return _dump({"error": "no_session"})
    url = str(args.get("url") or "").strip()
    if not url:
        return _dump({"error": "`url` is required."})

    base = None
    try:
        base = await _brief_store().load(brief_id_for(url))
    except ValueError:
        pass

    draft = await _draft_store().open(session, url, base=base)
    prog = _draft_progress(draft)
    _emit(
        ctx,
        {
            "type": "research.draft",
            "section": "open",
            "value": draft.brief,
            "url": draft.url,
            "filled": prog.filled,
            "total": prog.total,
            "line": prog.line,
        },
    )
    # A brand that was researched before has a saved brief already — say so.
    # Screens key their next move on `research.brief` (the board starts the
    # marketing kit off it), and a turn that only edits rows may never commit,
    # so "this chat is about that saved brief" must not wait for one.
    if base is not None:
        _emit(
            ctx,
            {
                "type": "research.brief",
                "briefId": brief_id_for(url),
                "saved": True,
                "url": url,
                "headline": str((draft.brief or {}).get("headline") or ""),
            },
        )
    return _dump(
        {
            "ok": True,
            "url": draft.url,
            "loaded_existing": base is not None,
            "progress": prog.line,
            "next_step": (
                "Fill the draft with research_set_* / research_add_* as you learn "
                "things, then research_draft_check and research_commit."
                if base is None
                else "The saved brief is now the draft. Rewrite only the rows you "
                "have new evidence for, then research_commit."
            ),
        }
    )


# ---------------------------------------------------------------------------
# Recording tools — the model judges, the tool checks at write time (15)
# ---------------------------------------------------------------------------

SET_HEADLINE_SCHEMA = _schema(
    "research_set_headline",
    (
        "Write the brief's one-line conclusion, in Korean. Write it last — a "
        "conclusion decided before the evidence is a guess. It should say where "
        "the brand lands in the US and the one thing that decides whether it "
        "works."
    ),
    {"headline": _s("한 줄 결론. Required.")},
    required=("headline",),
)

SET_BRAND_SCHEMA = _schema(
    "research_set_brand",
    (
        "Record what the brand's own pages say — the only primary source in the "
        "brief. Prices and claims exactly as printed ('₩29,000', not '~30k won'); "
        "site_claims feed the compliance queries and the claim grading, so copy "
        "the marketing sentences verbatim."
    ),
    {
        "name": _s("Brand name as the site states it. Required."),
        "category": _s("Product category, e.g. 'serum'."),
        "hero_products": _arr("The products the site leads with."),
        "site_prices": _arr("Prices as printed, currency included."),
        "site_claims": _arr("Marketing sentences the site makes, verbatim."),
        "tone": _s("The site's voice in one line."),
        "existing_channels": _arr("Channels the brand visibly runs today."),
        "pages": _arr("URLs actually fetched for this brief."),
    },
    required=("name",),
)

SET_POSITION_SCHEMA = _schema(
    "research_set_position",
    (
        "Record the US shelf position: which category slot, what it replaces, the "
        "price band and USD estimate, who sits next to it, and whether it is in "
        "the US already. Requires at least one evidence URL from a search hit — "
        "a slot with no page behind it is a guess wearing a fact's clothes."
    ),
    {
        "category_slot": _s("카테고리 자리 — one Korean line. Required."),
        "replaces": _s("What a buyer stops buying to buy this."),
        "price_band": _s("Shelf band.", enum=["drugstore", "masstige", "prestige", "unknown"]),
        "usd_estimate": _s("USD estimate for the hero product ('$28–34' is an answer)."),
        "neighbor_line": _s("옆자리 한 줄 — who sits next to it at that price."),
        "us_presence": _arr("Where it is already sold in the US ([] = not yet, itself a finding)."),
        "evidence": _arr("URLs that support the slot and the price. At least one. Required."),
    },
    required=("category_slot", "evidence"),
)

SET_PRODUCT_CLASS_SCHEMA = _schema(
    "research_set_product_class",
    (
        "Decide the FDA product class — it picks which rules the whole compliance "
        "section is judged against. `why` names the site claim or ingredient that "
        "decided it. Disagree with research_classify's hint when the claims say "
        "otherwise (a '미백' cosmetic is making a drug claim)."
    ),
    {
        "product_class": _s(
            "FDA class. Required.",
            enum=["cosmetic", "drug", "food", "dietary_supplement", "general_consumer", "unknown"],
        ),
        "why": _s("이 분류를 고른 이유 한 줄. Required."),
    },
    required=("product_class", "why"),
)

SET_PROP65_SCHEMA = _schema(
    "research_set_prop65",
    (
        "California Prop 65 status. 'flag' only when a search result actually "
        "names an ingredient or warning — then the URL is required. Never "
        "inferred from the category; when search showed nothing, say 'unknown'."
    ),
    {
        "status": _s("Required.", enum=["flag", "clear", "unknown"]),
        "note": _s("What was found, one line, Korean."),
        "ingredients": _arr("Ingredients the warning concerns."),
        "url": _s("The page that shows it. Required when status='flag'."),
    },
    required=("status",),
)

SET_FTC_SCHEMA = _schema(
    "research_set_ftc",
    (
        "FTC substantiation check: could the site's testimonials, endorsements "
        "and clinical wording be substantiated as written? 'flag' requires the "
        "note to say what the problem is."
    ),
    {
        "status": _s("Required.", enum=["flag", "clear", "unknown"]),
        "note": _s("What the problem is. Required when status='flag'."),
        "url": _s("Supporting page, if any."),
    },
    required=("status",),
)

ADD_PRESENCE_SCHEMA = _schema(
    "research_add_presence",
    (
        "Record one channel's measured activity: instagram, tiktok or amazon. A "
        "new brief needs all three rows before commit; a brief opened from an "
        "already-saved one does not. The same platform replaces the row. "
        "`unknown` means the account was found but the page would not load; "
        "`none` means you looked and the brand is not on that channel. Never "
        "write none for a page you could not read — that is how a brief claims "
        "the brand has no Instagram when it does. Counts stay as printed "
        "('12.4K', never 12400). active and dormant require a url."
    ),
    {
        "platform": _s("Required.", enum=["instagram", "tiktok", "amazon"]),
        "status": _s(
            "active = still posting · dormant = the account exists but has "
            "stopped · none = not on this channel · unknown = could not read it.",
            enum=["active", "dormant", "none", "unknown"],
        ),
        "handle": _s("Handle as printed. Amazon is the store or seller name."),
        "url": _s("Profile or store page. Required when status is active or dormant."),
        "followers": _s("Follower count as printed. Leave blank for Amazon."),
        "items": _s("Posts or videos as printed. Amazon: listing count."),
        "last_activity": _s("Most recent post, as observed ('2주 전', '2026-08')."),
        "note": _s(
            "Korean analysis, about three sentences: what this channel's activity "
            "means for a US launch. Do not restate the counts. Amazon: whether "
            "the brand controls the listing, the rating, and who the seller is."
        ),
        "evidence": _arr("Pages that support the row."),
    },
    required=("platform",),
)

ADD_COMPETITOR_SCHEMA = _schema(
    "research_add_competitor",
    (
        "Add one competitor row. `kind` is what stops the list collapsing into "
        "'other Korean brands' — the commit gate requires all three kinds. A "
        "second call with the same name replaces the row (that is how a price "
        "gets fixed)."
    ),
    {
        "kind": _s(
            "k_brand_in_us = K-brand already sold in the US · us_jtbd = US brand "
            "doing the same job · substitute = drugstore dupe / private label / "
            "'just CeraVe'. Required.",
            enum=["k_brand_in_us", "us_jtbd", "substitute"],
        ),
        "name": _s("Competitor name. Required."),
        "price": _s("Price as found, currency included. '' when no page showed one."),
        "message": _s("그들이 파는 메시지 — the promise they make, in their words."),
        "channels": _arr("Where they sell and talk."),
        "weakness": _s("약점 — the opening this brand could take."),
        "url": _s("The page the row comes from."),
    },
    required=("kind", "name"),
)

ADD_SEGMENT_SCHEMA = _schema(
    "research_add_segment",
    (
        "Add one customer segment, defined by a situation — never demographics "
        "alone. The commit gate wants three groups whose names AND situations "
        "differ; a new segment with the same situation as an existing one is "
        "refused (same customer written twice). Same name replaces the row."
    ),
    {
        "name": _s("Segment name. Required."),
        "situation": _s("불편·사용 상황 — when and why this person reaches for it. Required."),
        "reasons_to_buy": _arr("살 이유. At least one. Required."),
        "reasons_not_to_buy": _arr("안 살 이유. At least one. Required."),
        "first_message_en": _s("The first thing this person should read, in English."),
        "primary_channel": _s("Where to say it."),
        "success_metric": _s("성공 지표 — what would prove this segment works."),
    },
    required=("name", "situation", "reasons_to_buy", "reasons_not_to_buy"),
)

GRADE_CLAIM_SCHEMA = _schema(
    "research_grade_claim",
    (
        "Grade one sentence the site already says for the US: ok / rephrase / "
        "banned. rephrase and banned require safe_en — a verdict with no "
        "replacement tells the brand to stop talking, which is not usable "
        "advice. Same site_phrase replaces the row."
    ),
    {
        "site_phrase": _s("The sentence as the site prints it. Required."),
        "verdict": _s("Required.", enum=["ok", "rephrase", "banned"]),
        "safe_en": _s("What to say instead, in English. Required for rephrase/banned."),
        "why": _s("Why, in Korean, naming the rule it touches."),
    },
    required=("site_phrase", "verdict"),
)

ADD_BLOCKER_SCHEMA = _schema(
    "research_add_blocker",
    (
        "Add one import/sales blocker: facility registration, Prior Notice, "
        "MoCRA listing, an alcohol licence. blocker and warning severities "
        "require a source URL — an unsourced 'cannot be imported' is the most "
        "expensive sentence in the brief; without a page it belongs in "
        "research_add_gap. Same topic replaces the row."
    ),
    {
        "topic": _s("What is blocked. Required."),
        "severity": _s("Required.", enum=["blocker", "warning", "unknown"]),
        "detail": _s("무엇이 막히는지 + 다음 행동, Korean."),
        "url": _s("The page that shows it. Required for blocker/warning."),
    },
    required=("topic", "severity"),
)

ADD_LABELING_SCHEMA = _schema(
    "research_add_labeling_flag",
    (
        "Add one visible label problem — no INCI list, undeclared allergen, SPF "
        "talked about as a drug. Not a full formulation review. Same issue "
        "replaces the row."
    ),
    {
        "issue": _s("The label problem, one line. Required."),
        "severity": _s("Default 'warning'.", enum=["blocker", "warning", "unknown"]),
        "why": _s("Why it matters, Korean."),
        "url": _s("Supporting page, if any."),
    },
    required=("issue",),
)

ADD_ANGLE_SCHEMA = _schema(
    "research_add_angle",
    (
        "Add one segment × channel message hook, in English. The segment must "
        "already exist in the draft (research_add_segment first), and the hook "
        "must not reuse wording compliance graded banned/rephrase — both are "
        "checked and refused. Same segment+channel replaces the row."
    ),
    {
        "segment": _s("Name of an existing draft segment. Required."),
        "channel": _s("Where this hook runs."),
        "hook_en": _s("The hook, in English. Required."),
        "avoid": _arr("Wording to keep out of this angle."),
    },
    required=("segment", "hook_en"),
)

ADD_VOC_SCHEMA = _schema(
    "research_add_voc",
    (
        "Add one real customer quote with the page it came from. The URL must be "
        "absolute — a quote nobody can find is not voice-of-customer. Korean "
        "reviews count: they exist today and the US ones may not."
    ),
    {
        "quote": _s("The comment, verbatim. Required."),
        "url": _s("Absolute URL of the page. Required."),
        "market": _s("Where it was said.", enum=["kr", "us", "unknown"]),
        "about": _s(
            "Whose customer said it.", enum=["brand", "competitor", "category"]
        ),
    },
    required=("quote", "url"),
)

ADD_SOURCE_SCHEMA = _schema(
    "research_add_source",
    "Add one page the brief leans on. Absolute http(s) URLs only. Same URL replaces the row.",
    {
        "url": _s("Absolute URL. Required."),
        "note": _s("What this page supports, one line."),
    },
    required=("url",),
)

ADD_GAP_SCHEMA = _schema(
    "research_add_gap",
    (
        "Record something you could not source — the outlet for unsourced "
        "claims. Written as '가설(미검증)' so a gap never reads as a finding. Add "
        "gaps last: you only know what is missing after trying to find it."
    ),
    {"text": _s("The hypothesis or missing fact, Korean. Required.")},
    required=("text",),
)

#: (tool name, section, set|add, schema, args → row)
_WRITE_TOOLS: tuple[tuple[str, str, str, Dict[str, Any], Callable[[Dict[str, Any]], Any]], ...] = (
    ("research_set_headline", "headline", "set", SET_HEADLINE_SCHEMA, lambda a: a.get("headline")),
    ("research_set_brand", "brand", "set", SET_BRAND_SCHEMA, dict),
    ("research_set_position", "us_position", "set", SET_POSITION_SCHEMA, dict),
    ("research_set_product_class", "product_class", "set", SET_PRODUCT_CLASS_SCHEMA, dict),
    ("research_set_prop65", "prop65", "set", SET_PROP65_SCHEMA, dict),
    ("research_set_ftc", "ftc", "set", SET_FTC_SCHEMA, dict),
    ("research_add_presence", "presence", "add", ADD_PRESENCE_SCHEMA, dict),
    ("research_add_competitor", "competitors", "add", ADD_COMPETITOR_SCHEMA, dict),
    ("research_add_segment", "segments", "add", ADD_SEGMENT_SCHEMA, dict),
    ("research_grade_claim", "claims", "add", GRADE_CLAIM_SCHEMA, dict),
    ("research_add_blocker", "blockers", "add", ADD_BLOCKER_SCHEMA, dict),
    ("research_add_labeling_flag", "labeling", "add", ADD_LABELING_SCHEMA, dict),
    ("research_add_angle", "angles", "add", ADD_ANGLE_SCHEMA, dict),
    ("research_add_voc", "voc", "add", ADD_VOC_SCHEMA, dict),
    ("research_add_source", "sources", "add", ADD_SOURCE_SCHEMA, dict),
    ("research_add_gap", "gaps", "add", ADD_GAP_SCHEMA, lambda a: a.get("text")),
)


# ---------------------------------------------------------------------------
# Gate & read (5)
# ---------------------------------------------------------------------------

DRAFT_CHECK_SCHEMA = _schema(
    "research_draft_check",
    (
        "What the draft is still missing, and what is filled but would fail the "
        "commit gate. Call it before research_commit — a commit refusal is the "
        "same list, later."
    ),
)


async def handle_draft_check(_args: Dict[str, Any], **kw: Any) -> str:
    session = _session(kw)
    if not session:
        return _dump({"error": "no_session"})
    try:
        prog, problems = await _draft_store().check(session)
    except LookupError:
        return _dump(_NO_DRAFT)
    return _dump(
        {
            "progress": prog.line,
            "filled": prog.filled,
            "total": prog.total,
            "missing": prog.missing,
            "problems": problems,
            "ready": not problems,
        }
    )


DRAFT_GET_SCHEMA = _schema(
    "research_draft_get",
    "Read this session's draft so far — the whole thing, or one section.",
    {
        "section": _s(
            "One section, or omit for the whole draft.",
            enum=[s for s in _BRIEF_SECTIONS if s != "summary"],
        )
    },
)


async def handle_draft_get(args: Dict[str, Any], **kw: Any) -> str:
    session = _session(kw)
    if not session:
        return _dump({"error": "no_session"})
    draft = await _draft_store().get(session)
    if draft is None:
        return _dump(_NO_DRAFT)
    prog = _draft_progress(draft)
    section = str(args.get("section") or "").strip()
    if section:
        return _dump(
            {
                "url": draft.url,
                "section": section,
                "value": draft.brief.get(section),
                "progress": prog.line,
            }
        )
    return _dump({"url": draft.url, "draft": draft.brief, "progress": prog.line})


COMMIT_SCHEMA = _schema(
    "research_commit",
    (
        "Promote the draft to a saved brief. Runs the full gate: three competitor "
        "kinds, three distinct segments, a sourced position, graded claims, "
        "sourced blockers. On refusal you get the problems list and the draft "
        "stays — fix the named rows and commit again."
    ),
)


async def handle_commit(_args: Dict[str, Any], **kw: Any) -> str:
    ctx = kw.get("ctx")
    session = _session(kw)
    if not session:
        return _dump({"error": "no_session"})
    store = _draft_store()
    try:
        brief_id, problems = await store.commit(session, _brief_store())
    except LookupError:
        return _dump(_NO_DRAFT)
    if problems:
        return _dump(
            {
                "error": "rejected",
                "problems": problems,
                "next_step": (
                    "The draft was not saved. Fix each named problem with the "
                    "matching research_set_*/research_add_* call, then commit again."
                ),
            }
        )

    brief = await _brief_store().load(brief_id)
    _emit(
        ctx,
        {
            "type": "research.brief",
            "briefId": brief_id,
            "saved": True,
            "url": brief.url if brief else "",
            "headline": brief.headline if brief else "",
        },
    )
    payload: Dict[str, Any] = {"brief_id": brief_id, "saved": True}
    if brief is not None:
        payload["summary"] = brief.summary()
    payload["next_step"] = (
        "Lead with the headline, then the blockers if any. The screen shows the "
        "brief — do not restate it. Compliance is not legal advice; say so when "
        "you mention it."
    )
    return _dump(payload)


GET_SECTION_SCHEMA = _schema(
    "research_get_section",
    (
        "Read one section of a saved brief — pass brief_id or the brand url. "
        "section='summary' is the short shape (headline, counts, blockers, "
        "banned claims); ask for the one section a question needs instead of "
        "the whole 10KB brief. kind filters competitors."
    ),
    {
        "brief_id": _s("The saved brief's id."),
        "url": _s("The brand url, if you do not have the id."),
        "section": _s("Which section. Required.", enum=list(_BRIEF_SECTIONS)),
        "kind": _s(
            "competitors only — one kind.",
            enum=["k_brand_in_us", "us_jtbd", "substitute"],
        ),
    },
    required=("section",),
)


async def handle_get_section(args: Dict[str, Any], **kw: Any) -> str:
    brief_id = str(args.get("brief_id") or "").strip()
    url = str(args.get("url") or "").strip()
    if not brief_id and url:
        brief_id = brief_id_for(url)
    if not brief_id:
        return _dump({"error": "pass `brief_id` or `url`."})
    section = str(args.get("section") or "").strip()
    if section not in _BRIEF_SECTIONS:
        return _dump({"error": f"`section` must be one of {', '.join(_BRIEF_SECTIONS)}."})

    store = _brief_store()
    hosts = await _turn_hosts(kw)
    ours = _theirs(await store.list_ids(), hosts)
    if hosts is not None and brief_id not in ours:
        # Named a brief that is not this brand's. Answering it would be the
        # leak; answering with this brand's own briefs is the repair.
        brief_id = _same_host(brief_id, ours) or brief_id

    brief = await store.load(brief_id) if hosts is None or brief_id in ours else None
    if brief is None and url and url != brief_id and (hosts is None or url in ours):
        # Ids get passed in the `url` slot; hashing an id points at a brief
        # that cannot exist, so try what was actually typed before failing.
        alt = await store.load(url)
        if alt is not None:
            brief, brief_id = alt, url
    if brief is None:
        return _dump(
            {
                "error": "not_found",
                "brief_id": brief_id,
                "saved": ours,
                "next_step": (
                    "If the brief you want is in `saved`, call again with that "
                    "exact brief_id. Otherwise no brief exists for this brand — "
                    "offer to build one: research_draft_open, then the "
                    "collection and recording tools. Everything in `saved` is "
                    "this brand's; never name a brief that is not listed there."
                ),
            }
        )

    if section == "summary":
        value: Any = brief.summary()
    elif section == "competitors":
        kind = str(args.get("kind") or "").strip()
        rows = brief.competitors_of(kind) if kind else brief.competitors
        value = [c.model_dump(mode="json") for c in rows]
    else:
        raw = getattr(brief, section)
        value = raw.model_dump(mode="json") if hasattr(raw, "model_dump") else raw
        if isinstance(raw, list):
            value = [r.model_dump(mode="json") if hasattr(r, "model_dump") else r for r in raw]
    return _dump({"brief_id": brief_id, "section": section, "value": value})


LIST_SCHEMA = _schema(
    "research_list",
    "List the brief ids saved for the brand this chat is about.",
)


async def handle_list(_args: Dict[str, Any], **kw: Any) -> str:
    hosts = await _turn_hosts(kw)
    return _dump({"brief_ids": _theirs(await _brief_store().list_ids(), hosts)})


# ---------------------------------------------------------------------------
# Registration
# ---------------------------------------------------------------------------

_EMOJI = {
    "research_fetch_page": "🌐",
    "research_check_presence": "📡",
    "research_search": "🔎",
    "research_classify": "🧪",
    "research_queries": "🗒",
    "research_draft_open": "📝",
    "research_draft_check": "✅",
    "research_draft_get": "📄",
    "research_commit": "💾",
    "research_get_section": "📋",
    "research_list": "🗂",
}


def register(ctx) -> None:
    ctx.register_tool(
        name="market_research_run",
        toolset=TOOLSET,
        schema=RUN_SCHEMA,
        handler=handle_run,
        emoji="🧭",
    )

    for name, schema, handler in (
        ("research_fetch_page", FETCH_PAGE_SCHEMA, handle_fetch_page),
        ("research_check_presence", CHECK_PRESENCE_SCHEMA, handle_check_presence),
        ("research_search", SEARCH_SCHEMA, handle_search),
        ("research_classify", CLASSIFY_SCHEMA, handle_classify),
        ("research_queries", QUERIES_SCHEMA, handle_queries),
        ("research_draft_open", DRAFT_OPEN_SCHEMA, handle_draft_open),
        ("research_draft_check", DRAFT_CHECK_SCHEMA, handle_draft_check),
        ("research_draft_get", DRAFT_GET_SCHEMA, handle_draft_get),
        ("research_commit", COMMIT_SCHEMA, handle_commit),
        ("research_get_section", GET_SECTION_SCHEMA, handle_get_section),
        ("research_list", LIST_SCHEMA, handle_list),
    ):
        ctx.register_tool(
            name=name, toolset=TOOLSET, schema=schema, handler=handler, emoji=_EMOJI[name]
        )

    for name, section, mode, schema, to_row in _WRITE_TOOLS:
        ctx.register_tool(
            name=name,
            toolset=TOOLSET,
            schema=schema,
            handler=_write_handler(section, mode, to_row),
            emoji="✏️",
        )
    # The skill is not registered here: ``skills/market-research/`` is picked up
    # from ``ASCENT_SKILLS_DIR`` like every other skill, and registering it
    # again would list it twice for Kay.
