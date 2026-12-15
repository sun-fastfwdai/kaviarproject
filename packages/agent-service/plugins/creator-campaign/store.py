"""Postgres brief store: one ``campaign_briefs`` row per campaign.

Used by the plugin only when it runs inside Ascent with a bound campaign
(a real ``campaigns.id`` uuid) and a live asyncpg pool — otherwise the
original file store (``brief.FileBriefStore``) stays in charge, so the
plugin still works under Hermes and in offline tests.

The full plugin brief (fields + sources + search bookkeeping) is stored
verbatim in the ``intake`` JSONB column; ``project_columns`` additionally
maps the free-text fields onto the typed Prisma columns (``objective``,
``budget``, ``product_info``, ``compensation``, ``usage_rights``,
``posting_requirements``, ...) so the web app can read them without
knowing the plugin's shape. ``ready`` mirrors ``intake.status == "final"``
(the user approved the proposal).
"""

from __future__ import annotations

import importlib.util
import json
import re
import sys
import uuid
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple


def _plays():
    name = "creator_campaign_plays"
    if name in sys.modules:
        return sys.modules[name]
    path = Path(__file__).resolve().parent / "plays.py"
    spec = importlib.util.spec_from_file_location(name, path)
    mod = importlib.util.module_from_spec(spec)
    sys.modules[name] = mod
    assert spec.loader is not None
    spec.loader.exec_module(mod)
    return mod

#: Outreach playbooks the web app knows
#: (packages/shared/src/outreach/playbooks.ts). Anything else is ignored.
PLAYBOOKS: Tuple[str, ...] = ("product_seeding", "paid_collab_call", "paid_direct", "affiliate")

# The suffix must not run into more letters: the "K" of "5,000,000 KRW" is a
# currency code, not a thousands multiplier ("만원"-style Korean tails are fine).
_BUDGET_TOKEN = re.compile(r"(\d+(?:\.\d+)?)\s*(k|m|천|만|억)?(?![a-zA-Z0-9])", re.IGNORECASE)
_BUDGET_MULTIPLIERS = {
    "k": 1_000,
    "m": 1_000_000,
    "천": 1_000,
    "만": 10_000,
    "억": 100_000_000,
}


def parse_budget_amount(raw: Any) -> Optional[float]:
    """Best-effort single number from a budget string; ``None`` for ranges.

    "5,000,000 KRW" -> 5000000, "500만원" -> 5000000, "$3k" -> 3000,
    "$3k-5k" -> None (a range doesn't fit one DECIMAL column).
    """
    if raw is None:
        return None
    if isinstance(raw, (int, float)):
        return float(raw)
    text = str(raw).replace(",", "")
    tokens = [t for t in _BUDGET_TOKEN.findall(text) if t[0]]
    if len(tokens) != 1:
        return None
    number, suffix = tokens[0]
    try:
        value = float(number) * _BUDGET_MULTIPLIERS.get(suffix.lower(), 1)
    except ValueError:
        return None
    return value if value > 0 else None


def _compact(mapping: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    out = {k: v for k, v in mapping.items() if v not in (None, "", [], {})}
    return out or None


def _crit_display(brief: Dict[str, Any], name: str) -> Optional[str]:
    entry = (brief.get("criteria") or {}).get(name)
    return entry.get("display") if isinstance(entry, dict) else None


def _text(value: Any) -> Optional[str]:
    if value is None:
        return None
    text = str(value).strip()
    return text or None


def project_columns(brief: Dict[str, Any]) -> Dict[str, Any]:
    """Map plugin brief fields + criteria onto the typed ``campaign_briefs`` columns."""
    f = brief.get("fields", {})
    excluded = _crit_display(brief, "excluded_topics")
    open_ended = {"제한 없음", "no limit"}
    guidelines = " / ".join(
        s for s in (f.get("tone"), excluded and str(excluded).strip().lower() not in open_ended and excluded) if s
    )
    return {
        "objective": f.get("goals") or None,
        "target_audience": _compact(
            {
                "description": f.get("target_audience"),
                "market": _crit_display(brief, "market"),
                "language": _crit_display(brief, "language"),
                "gender": _crit_display(brief, "gender"),
            }
        ),
        "product_info": _compact(
            {
                "brand": f.get("brand"),
                "product": f.get("product"),
                "product_url": f.get("product_url"),
            }
        ),
        "content_guidelines": guidelines or None,
        "timeline": _compact({"description": f.get("timeline")}),
        "budget": parse_budget_amount(f.get("budget")),
        "platform_requirements": _compact(
            {
                "platforms": f.get("platforms"),
                "creator_tier": _crit_display(brief, "creator_tier"),
                "account_type": _crit_display(brief, "account_type"),
                "topics": _crit_display(brief, "topics"),
                "creator_count": f.get("creator_count"),
                "campaign_type": f.get("campaign_type"),
            }
        ),
        "deliverables": _compact({"description": f.get("deliverables")}),
        "compensation": _compact({"text": _text(f.get("compensation")), "commission_rate": _text(f.get("commission_rate"))}),
        "usage_rights": _compact(
            {
                "text": _text(f.get("usage_rights")),
                "spark_ads": _text(f.get("spark_ads")),
                "collab_boost": _text(f.get("collab_boost")),
                "exclusivity": _text(f.get("exclusivity")),
                "content_retention_days": _text(f.get("content_retention_days")),
            }
        ),
        "posting_requirements": _compact(
            {
                "posting_mode": _text(f.get("posting_mode")),
                "content_due": _text(f.get("content_due")),
                "approval_required": _text(f.get("approval_required")),
                "revision_rounds": _text(f.get("revision_rounds")),
                "content_formats": _text(f.get("content_formats")),
                "asset_count": _text(f.get("asset_count")),
                "disclosure": _text(f.get("disclosure")),
            }
        ),
        "ready": brief.get("status") == "final",
    }


_UPSERT_SQL = """
INSERT INTO campaign_briefs (
    id, campaign_id, intake, objective, target_audience, product_info,
    content_guidelines, timeline, budget, platform_requirements, deliverables,
    compensation, usage_rights, posting_requirements,
    ready, created_at, updated_at
) VALUES (
    $1::uuid, $2::uuid, $3::jsonb, $4, $5::jsonb, $6::jsonb,
    $7, $8::jsonb, $9, $10::jsonb, $11::jsonb,
    $12::jsonb, $13::jsonb, $14::jsonb,
    $15, now(), now()
)
ON CONFLICT (campaign_id) DO UPDATE SET
    intake = EXCLUDED.intake,
    objective = EXCLUDED.objective,
    target_audience = EXCLUDED.target_audience,
    product_info = EXCLUDED.product_info,
    content_guidelines = EXCLUDED.content_guidelines,
    timeline = EXCLUDED.timeline,
    budget = EXCLUDED.budget,
    platform_requirements = EXCLUDED.platform_requirements,
    deliverables = EXCLUDED.deliverables,
    compensation = EXCLUDED.compensation,
    usage_rights = EXCLUDED.usage_rights,
    posting_requirements = EXCLUDED.posting_requirements,
    ready = EXCLUDED.ready,
    updated_at = now()
"""


#: The playbook lives on the campaign, not the brief: the outreach code reads
#: it per campaign and the brief row has no column for it.
_PLAYBOOK_SQL = "UPDATE campaigns SET playbook = $2, updated_at = now() WHERE id = $1::uuid"


def chosen_playbook(brief: Dict[str, Any]) -> Optional[str]:
    """Playbook derived from ``offers``, else ``campaign_type``, else an explicit value.

    Offers win: an ad-only selection is ``paid_direct``, which ``campaign_type``
    ``ad_creative`` alone would not say. An unknown explicit playbook is dropped
    rather than written — a typo must fall back to the default instead of
    turning shipping off.
    """
    fields = brief.get("fields") or {}
    from_offers = _plays().playbook_from_offers(fields.get("offers"))
    if from_offers in PLAYBOOKS:
        return from_offers
    derived = _plays().playbook_for(fields.get("campaign_type"))
    if derived:
        return derived
    raw = fields.get("playbook")
    if not isinstance(raw, str):
        return None
    value = raw.strip().lower().replace("-", "_").replace(" ", "_")
    return value if value in PLAYBOOKS else None


def _dump_json(value: Any) -> Optional[str]:
    return None if value is None else json.dumps(value, ensure_ascii=False)


def _campaign_type(row: Any) -> Optional[str]:
    """Intake campaign type already stored on the brief, if the row has one."""
    if not isinstance(row, dict):
        return None
    raw = row.get("intake")
    if isinstance(raw, str):
        try:
            raw = json.loads(raw)
        except json.JSONDecodeError:
            return None
    if not isinstance(raw, dict):
        return None
    fields = raw.get("fields")
    if not isinstance(fields, dict):
        return None
    value = fields.get("campaignType")
    if isinstance(value, str) and value.strip():
        return value.strip()
    return None


class PostgresBriefStore:
    """``BriefStore`` over an asyncpg pool. ``campaign_id`` must be a real
    ``campaigns.id`` uuid (the FK is enforced) — session-derived ids never
    reach this store."""

    def __init__(self, pool: Any) -> None:
        self._pool = pool

    async def load(self, campaign_id: str) -> Optional[Dict[str, Any]]:
        async with self._pool.acquire() as conn:
            row = await conn.fetchrow(
                "SELECT intake FROM campaign_briefs WHERE campaign_id = $1::uuid",
                campaign_id,
            )
        if row is None:
            return None
        raw = row["intake"]
        if raw is None:
            return None
        if isinstance(raw, str):
            try:
                raw = json.loads(raw)
            except json.JSONDecodeError:
                return None
        return raw if isinstance(raw, dict) else None

    async def campaign_stage(self, campaign_id: str) -> Optional[str]:
        async with self._pool.acquire() as conn:
            stage = await conn.fetchval(
                "SELECT stage FROM campaigns WHERE id = $1::uuid", campaign_id
            )
        return str(stage) if stage is not None else None

    async def save(self, brief: Dict[str, Any]) -> None:
        cols = project_columns(brief)
        async with self._pool.acquire() as conn:
            # The intake form writes campaignType. A later brief save must not drop it.
            kept = _campaign_type(await conn.fetchrow(
                "SELECT intake FROM campaign_briefs WHERE campaign_id = $1::uuid",
                brief["campaign_id"],
            ))
            fields = brief.setdefault("fields", {})
            if kept and isinstance(fields, dict) and not str(fields.get("campaignType") or "").strip():
                fields["campaignType"] = kept
            await conn.execute(
                _UPSERT_SQL,
                str(uuid.uuid4()),
                brief["campaign_id"],
                json.dumps(brief, ensure_ascii=False),
                cols["objective"],
                _dump_json(cols["target_audience"]),
                _dump_json(cols["product_info"]),
                cols["content_guidelines"],
                _dump_json(cols["timeline"]),
                cols["budget"],
                _dump_json(cols["platform_requirements"]),
                _dump_json(cols["deliverables"]),
                _dump_json(cols["compensation"]),
                _dump_json(cols["usage_rights"]),
                _dump_json(cols["posting_requirements"]),
                bool(cols["ready"]),
            )
            playbook = chosen_playbook(brief)
            if playbook:
                await conn.execute(_PLAYBOOK_SQL, brief["campaign_id"], playbook)

    async def list_ids(self) -> List[str]:
        async with self._pool.acquire() as conn:
            rows = await conn.fetch(
                "SELECT campaign_id::text AS campaign_id FROM campaign_briefs "
                "WHERE intake IS NOT NULL ORDER BY campaign_id"
            )
        return [r["campaign_id"] for r in rows]
