"""Read-only source loaders every agent can reuse.

One function per source, each taking a :class:`ContextScope` and returning a
:class:`SourceResult`. They do not compose a bundle, decide what is required,
or phrase a question — an agent's own context module does that, because what
"enough context" means differs per agent.

Ownership comes from the scope, not from the query arguments: a campaign-scoped
read follows ``campaigns.brand_id`` to reach the brand, so it can only ever land
inside the tenant the session was already bound to. A brand-scoped read is for
profiles that have no campaign (``thread_role: brand``).

Every loader degrades: a bad uuid, a dropped connection or a missing table
returns ``error`` rather than raising, so one unreadable source cannot end a
turn that the other sources could still serve.
"""

from __future__ import annotations

import json
import logging
from pathlib import Path
from typing import Any, Optional

from .storefront import store_product_url
from .types import (
    BrandInfo,
    CampaignSnapshot,
    ContextScope,
    EmailConnection,
    MetaAdsConnection,
    SourceResult,
    StoreCatalog,
    StoreProduct,
)

logger = logging.getLogger("ascent.context")

# Kaviar stores the category on the brand. There is no tagline column.
_BRAND_BY_CAMPAIGN = """
SELECT b.id::text AS id, b.name, b.website, NULL::text AS tagline, b.category AS industry
FROM campaigns c
JOIN brands b ON b.id = c.brand_id
WHERE c.id = $1::uuid
"""

_BRAND_BY_ID = """
SELECT b.id::text AS id, b.name, b.website, NULL::text AS tagline, b.category AS industry
FROM brands b
WHERE b.id = $1::uuid
"""

# The token columns are deliberately not selected: nothing downstream may leak
# what it never received.
#
# A brand can connect several mailboxes, so both queries pick one explicitly.
# They used to rely on a unique brand_id and would now return whichever row the
# planner happened to reach first — the agent's prompt would name a different
# address between turns for no visible reason. The count of mailboxes is what
# the agent needs for capacity; the address is only to say who is writing, so
# the oldest one is a stable answer.
# Mailbox count prefers the brand's assigned outreach pool. The brand's own
# Gmail is only the count when nothing is pinned. The address is selected so
# a missing row stays distinguishable from a failed read; callers do not put
# it on the brief.
# A mailbox belongs to a brand through brand_outreach_mailboxes. The connection
# row itself has no brand_id.
_EMAIL_BY_CAMPAIGN = """
SELECT pool.email AS email, pool.status AS status, pool.n AS mailbox_count
FROM campaigns c
JOIN LATERAL (
  SELECT x.email, x.status, count(*) OVER ()::int AS n
  FROM brand_outreach_mailboxes p
  JOIN email_connections x ON x.id = p.email_connection_id
  WHERE p.brand_id = c.brand_id AND x.status = 'connected'
  ORDER BY p.created_at ASC
  LIMIT 1
) pool ON true
WHERE c.id = $1::uuid
"""

_EMAIL_BY_BRAND = """
SELECT pool.email AS email, pool.status AS status, pool.n AS mailbox_count
FROM (SELECT $1::uuid AS brand_id) b
JOIN LATERAL (
  SELECT x.email, x.status, count(*) OVER ()::int AS n
  FROM brand_outreach_mailboxes p
  JOIN email_connections x ON x.id = p.email_connection_id
  WHERE p.brand_id = b.brand_id AND x.status = 'connected'
  ORDER BY p.created_at ASC
  LIMIT 1
) pool ON true
"""

# Same rule as the mailbox above: the token column is not selected, so nothing
# downstream can leak what it never received. A connection is per brand
# (unique index), which is why there is no campaign-scoped variant — an ads
# chat threads on a brand.
_META_ADS_BY_BRAND = """
SELECT status, ad_account_id, ad_account_name, currency, meta_user_name,
       page_id, page_name, pages
FROM meta_ads_connections
WHERE brand_id = $1::uuid
"""

# The newest store for the brand. A brand with several storefronts is rare and
# the latest one is the one being worked on, which is the same rule the
# TypeScript catalog read uses.
_STORE_BY_CAMPAIGN = """
SELECT s.slug, s.data
FROM campaigns c
JOIN stores s ON s.brand_id = c.brand_id
WHERE c.id = $1::uuid
ORDER BY s.created_at DESC
LIMIT 1
"""

_STORE_BY_BRAND = """
SELECT s.slug, s.data
FROM stores s
WHERE s.brand_id = $1::uuid
ORDER BY s.created_at DESC
LIMIT 1
"""

_BRAND_OF_CAMPAIGN = """
SELECT brand_id::text AS brand_id
FROM campaigns
WHERE id = $1::uuid
"""

_CAMPAIGN_SNAPSHOT = """
SELECT c.id::text AS id, c.name, c.stage, c.playbook, c.brand_id::text AS brand_id,
       b.intake, b.product_info, b.budget::text AS budget, b.ready
FROM campaigns c
LEFT JOIN campaign_briefs b ON b.campaign_id = c.id
WHERE c.id = $1::uuid
"""


async def _fetchrow(pool: Any, sql: str, arg: str) -> Any:
    async with pool.acquire() as conn:
        return await conn.fetchrow(sql, arg)


def _page_names(raw: Any) -> tuple[str, ...]:
    """Page names from the cached JSON list. Ids stay out of the prompt."""
    if isinstance(raw, str):
        try:
            raw = json.loads(raw)
        except json.JSONDecodeError:
            return ()
    if not isinstance(raw, list):
        return ()
    names: list[str] = []
    for item in raw:
        if isinstance(item, dict) and item.get("name"):
            names.append(str(item["name"]))
    return tuple(names)


def _parse_json(raw: Any) -> Optional[dict]:
    if raw is None:
        return None
    if isinstance(raw, str):
        try:
            raw = json.loads(raw)
        except json.JSONDecodeError:
            return None
    return raw if isinstance(raw, dict) else None


async def load_brand(pool: Any, scope: ContextScope) -> SourceResult[BrandInfo]:
    """The brand this chat is about, via its campaign or directly."""
    source = "brands"
    if pool is None:
        return SourceResult.failed(source, "no database pool")
    if scope.campaign_id:
        sql, arg = _BRAND_BY_CAMPAIGN, scope.campaign_id
    elif scope.brand_id:
        sql, arg = _BRAND_BY_ID, scope.brand_id
    else:
        return SourceResult.absent(source)

    try:
        row = await _fetchrow(pool, sql, arg)
    except Exception as exc:  # noqa: BLE001 - bad uuid, lost connection, missing table
        logger.warning("brand load failed for scope %s", scope, exc_info=True)
        return SourceResult.failed(source, str(exc))
    if row is None:
        return SourceResult.absent(source)
    return SourceResult.loaded(
        source,
        BrandInfo(
            id=row["id"],
            name=row["name"],
            website=row["website"],
            tagline=row["tagline"],
            industry=row["industry"],
        ),
    )


async def load_email_connection(pool: Any, scope: ContextScope) -> SourceResult[EmailConnection]:
    """The brand's outreach mailbox.

    ``absent`` means no mailbox was ever connected. A row that exists but is
    revoked or erroring comes back ``ok`` with ``connected=False``, so a caller
    can tell "set one up" from "reconnect the one you have".
    """
    source = "email_connections"
    if pool is None:
        return SourceResult.failed(source, "no database pool")
    if scope.campaign_id:
        sql, arg = _EMAIL_BY_CAMPAIGN, scope.campaign_id
    elif scope.brand_id:
        sql, arg = _EMAIL_BY_BRAND, scope.brand_id
    else:
        return SourceResult.absent(source)

    try:
        row = await _fetchrow(pool, sql, arg)
    except Exception as exc:  # noqa: BLE001
        logger.warning("email connection load failed for scope %s", scope, exc_info=True)
        return SourceResult.failed(source, str(exc))
    if row is None:
        return SourceResult.absent(source)
    status = row["status"]
    return SourceResult.loaded(
        source,
        EmailConnection(
            connected=status == "connected",
            email=row["email"],
            status=status,
            mailbox_count=int(row["mailbox_count"] or 0),
        ),
    )


async def load_meta_ads_connection(pool: Any, scope: ContextScope) -> SourceResult[MetaAdsConnection]:
    """The brand's Meta ad account.

    ``absent`` means the brand never connected Meta. A row that exists but is
    revoked, erroring, or has no ad account picked comes back ``ok`` with
    ``connected`` / ``ready`` saying which — "reconnect", "pick an account"
    and "set one up" are three different things to tell a person.
    """
    source = "meta_ads_connections"
    if pool is None:
        return SourceResult.failed(source, "no database pool")
    if not scope.brand_id:
        return SourceResult.absent(source)

    try:
        row = await _fetchrow(pool, _META_ADS_BY_BRAND, scope.brand_id)
    except Exception as exc:  # noqa: BLE001
        logger.warning("meta ads connection load failed for scope %s", scope, exc_info=True)
        return SourceResult.failed(source, str(exc))
    if row is None:
        return SourceResult.absent(source)
    status = row["status"]
    connected = status == "connected"
    ad_account_id = row["ad_account_id"]
    return SourceResult.loaded(
        source,
        MetaAdsConnection(
            connected=connected,
            ready=connected and bool(ad_account_id),
            status=status,
            ad_account_id=ad_account_id,
            ad_account_name=row["ad_account_name"],
            currency=row["currency"],
            meta_user_name=row["meta_user_name"],
            page_id=row.get("page_id"),
            page_name=row.get("page_name"),
            page_names=_page_names(row.get("pages")),
        ),
    )


#: Enough for an agent to pick one by name without filling the prompt.
_STORE_PRODUCT_LIMIT = 8


def _store_products(data: Any, slug: str) -> tuple[StoreProduct, ...]:
    doc = _parse_json(data)
    rows = doc.get("products") if isinstance(doc, dict) else None
    if not isinstance(rows, list):
        return ()
    out: list[StoreProduct] = []
    for row in rows:
        if not isinstance(row, dict) or row.get("hidden") is True:
            continue
        title = str(row.get("title") or "").strip()
        if not title:
            continue
        price = str(row.get("price") or "").strip() or None
        out.append(
            StoreProduct(
                title=title,
                url=store_product_url(slug, str(row.get("handle") or "")),
                price=price,
            )
        )
        if len(out) >= _STORE_PRODUCT_LIMIT:
            break
    return tuple(out)


def _launch2_dir() -> Path | None:
    """Local dev keeps the shop in a file the Next app reads. Postgres often has no row."""
    here = Path(__file__).resolve()
    for parent in here.parents:
        directory = parent / "apps" / "web" / ".data" / "launch2"
        if directory.is_dir():
            return directory
    return None


def _newest_file_store(brand_id: str) -> dict[str, Any] | None:
    directory = _launch2_dir()
    if directory is None:
        return None
    newest: dict[str, Any] | None = None
    newest_at = ""
    for path in directory.glob("*.json"):
        try:
            doc = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            continue
        if not isinstance(doc, dict) or str(doc.get("brandId") or "") != brand_id:
            continue
        created = str(doc.get("createdAt") or "")
        if newest is None or created >= newest_at:
            newest = doc
            newest_at = created
    return newest


async def _file_store(pool: Any, scope: ContextScope) -> SourceResult[StoreCatalog] | None:
    """The file shop, when this brand has one and the database does not.

    Local dev serves `/store` from `apps/web/.data/launch2`. A catalog that
    lives only there is still the catalog — otherwise the agent picks a product
    page off the brand's website.
    """
    source = "stores"
    brand_id = scope.brand_id
    if not brand_id and scope.campaign_id:
        try:
            row = await _fetchrow(pool, _BRAND_OF_CAMPAIGN, scope.campaign_id)
        except Exception:  # noqa: BLE001 - the database read already failed closed
            return None
        if row and row.get("brand_id"):
            brand_id = str(row["brand_id"])
    if not brand_id:
        return None
    doc = _newest_file_store(brand_id)
    if doc is None:
        return None
    slug = str(doc.get("slug") or "").strip()
    if not slug:
        return None
    return SourceResult.loaded(source, StoreCatalog(slug=slug, products=_store_products(doc, slug)))


async def load_store_catalog(pool: Any, scope: ContextScope) -> SourceResult[StoreCatalog]:
    """The brand's Kay store and the products on it, each with its own page.

    ``absent`` means the brand has no store yet, which is a normal state for a
    campaign built before the shop. Agents use this to link the product being
    offered rather than the brand's homepage.
    """
    source = "stores"
    if pool is None:
        return SourceResult.failed(source, "no database pool")
    if scope.campaign_id:
        sql, arg = _STORE_BY_CAMPAIGN, scope.campaign_id
    elif scope.brand_id:
        sql, arg = _STORE_BY_BRAND, scope.brand_id
    else:
        return SourceResult.absent(source)

    try:
        row = await _fetchrow(pool, sql, arg)
    except Exception as exc:  # noqa: BLE001 - bad uuid, lost connection, missing table
        if type(exc).__name__ == "UndefinedTableError":
            return SourceResult.absent(source)
        logger.warning("store catalog load failed for scope %s", scope, exc_info=True)
        return SourceResult.failed(source, str(exc))
    if row is None:
        filed = await _file_store(pool, scope)
        if filed is not None:
            return filed
        return SourceResult.absent(source)
    slug = str(row["slug"])
    return SourceResult.loaded(source, StoreCatalog(slug=slug, products=_store_products(row["data"], slug)))


async def load_campaign_snapshot(pool: Any, scope: ContextScope) -> SourceResult[CampaignSnapshot]:
    """The campaign row and its brief-intake JSON in one read."""
    source = "campaigns"
    if pool is None:
        return SourceResult.failed(source, "no database pool")
    if not scope.campaign_id:
        return SourceResult.absent(source)

    try:
        row = await _fetchrow(pool, _CAMPAIGN_SNAPSHOT, scope.campaign_id)
    except Exception as exc:  # noqa: BLE001
        logger.warning("campaign snapshot load failed for %s", scope.campaign_id, exc_info=True)
        return SourceResult.failed(source, str(exc))
    if row is None:
        return SourceResult.absent(source)
    return SourceResult.loaded(
        source,
        CampaignSnapshot(
            id=row["id"],
            name=row["name"],
            stage=row["stage"],
            brand_id=row["brand_id"],
            playbook=row["playbook"],
            brief_intake=_kaviar_intake(row),
        ),
    )


def _cell(row: Any, key: str) -> Any:
    try:
        return row[key]
    except (KeyError, IndexError, TypeError):
        return None


def _kaviar_intake(row: Any) -> Optional[dict]:
    """The stored intake, filled in from the brief columns Kaviar edits on the page.

    The page writes the product and the budget on those columns and on the
    intake object, and it does not set ``intake.status``. Without this, a
    campaign that already has both looks like one that has no brief.
    """
    intake = _parse_json(row["intake"])
    product_info = _parse_json(_cell(row, "product_info"))
    budget = _cell(row, "budget")
    ready = _cell(row, "ready")
    name = product_info.get("name") if isinstance(product_info, dict) else None
    name = name.strip() if isinstance(name, str) else ""
    if intake is None and not name and budget in (None, "") and not ready:
        return None
    merged = dict(intake or {})
    if name and not merged.get("product"):
        merged["product"] = name
    if budget not in (None, "") and merged.get("budget") in (None, ""):
        merged["budget"] = budget
    if ready and not merged.get("status"):
        merged["status"] = "final"
    return merged or None
