"""Durable state for creator sourcing: sessions, candidates, rate model.

Two interchangeable stores:

- :class:`PostgresSourcingStore` — asyncpg over ``sourcing_sessions`` /
  ``sourcing_candidates`` / ``sourcing_rate_models`` (+ ``influencers``
  upserts). Used whenever Ascent hands the plugin a live pool.
- :class:`MemorySourcingStore` — process-global dicts with identical
  semantics. Used by unit/loop tests and when no pool is bound (Hermes
  standalone, offline eval). Not a file store — state lives for the process.

The **seen set is the unique key** ``(campaign_id, platform, canonical_handle)``:
inserting an already-seen creator is silently skipped and counted as a
duplicate, in both stores, so no round can resurface a candidate.
``canonical_handle`` is the single normalization both insert and dedupe use.
"""

from __future__ import annotations

import importlib.util
import json
import re
import sys
import uuid
from pathlib import Path
from typing import Any, Dict, Iterable, List, Mapping, Optional, Tuple


def _sibling(name: str):
    """Path-based sibling import — works however this plugin was loaded
    (hermes_plugins namespace, pytest by file path, ad-hoc scripts)."""
    qualname = f"{__name__.rsplit('.', 1)[0]}._{name}" if "." in __name__ else f"creator_sourcing_{name}"
    if qualname in sys.modules:
        return sys.modules[qualname]
    spec = importlib.util.spec_from_file_location(qualname, Path(__file__).resolve().parent / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    sys.modules[qualname] = module
    spec.loader.exec_module(module)
    return module


funnel = _sibling("funnel")

# ---------------------------------------------------------------------------
# Canonical handle


_URL_RE = re.compile(r"^https?://", re.IGNORECASE)
_STRIP_RE = re.compile(r"[\s@]+")


def canonical_handle(raw: str) -> str:
    """Lowercase, strip ``@``/whitespace, and reduce profile URLs to the
    trailing path segment — '@Jane.Doe ' and 'https://instagram.com/jane.doe/'
    both become 'jane.doe'."""
    text = (raw or "").strip()
    if _URL_RE.match(text):
        path = text.split("?", 1)[0].rstrip("/")
        text = path.rsplit("/", 1)[-1]
    return _STRIP_RE.sub("", text).lower()


def _candidate_key(platform: str, handle: str) -> Tuple[str, str]:
    return (platform.lower(), canonical_handle(handle))


LANE_SEED = "seed"
LANE_OUTREACH = "outreach"


def new_candidate(
    *,
    platform: str,
    handle: str,
    source: str,
    status: str = "fetched",
    lane: str = LANE_SEED,
    followers: int = 0,
    engagement_rate: float = 0.0,
    tags: Optional[List[str]] = None,
    payload: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    return {
        "platform": platform.lower(),
        "handle": handle.lstrip("@"),
        "canonical_handle": canonical_handle(handle),
        "source": source,
        "lane": lane if lane in (LANE_SEED, LANE_OUTREACH) else LANE_SEED,
        "status": status,  # fetched | pooled | duplicate
        "swipe": "pending",  # pending | liked | passed (web API writes liked/passed)
        "swipe_processed": False,
        "email_status": "unknown",  # unknown | found | missing | failed
        "email": None,
        "followers": int(followers or 0),
        "engagement_rate": float(engagement_rate or 0.0),
        "tags": list(tags or []),
        "payload": payload or {},
    }


def pool_status(rows: List[Dict[str, Any]], target_candidates: int) -> Dict[str, Any]:
    """Progress of both lanes.

    The seed lane is the swipe deck: ``liked`` there are the lookalike seeds.
    The outreach lane is the final candidate table: ``candidates`` is what is
    listed, ``selected`` is what the user actually picked — and *selected* is
    what the target is measured against. Email is reported (``withEmail``) but
    never gates progress.
    """
    seeds = [r for r in rows if r.get("lane", LANE_SEED) == LANE_SEED]
    outreach = [r for r in rows if r.get("lane") == LANE_OUTREACH]
    live = [r for r in outreach if r["status"] != "duplicate"]
    liked = sum(1 for r in seeds if r["swipe"] == "liked")
    pending_seed = sum(1 for r in seeds if r["swipe"] == "pending" and r["status"] != "duplicate")
    pending_outreach = sum(1 for r in live if r["swipe"] == "pending")
    candidates = sum(1 for r in live if r["swipe"] != "passed")
    selected = sum(1 for r in live if r["swipe"] == "liked")
    with_email = sum(1 for r in live if r["email_status"] == "found" and r["swipe"] != "passed")
    return {
        "liked": liked,
        "pending": pending_seed + pending_outreach,
        "pendingSeed": pending_seed,
        "pendingOutreach": pending_outreach,
        "seen": len(rows),
        "candidates": candidates,
        "selected": selected,
        "withEmail": with_email,
        "targetCandidates": target_candidates,
        "shortfall": max(0, target_candidates - selected),
        "seedTarget": funnel.SEED_POOL_TARGET,
        "seedMax": funnel.SEED_POOL_MAX,
        "seedReady": liked >= funnel.MIN_SEED_POOL,
        "seedTargetMet": liked >= funnel.SEED_POOL_TARGET,
        "seedFull": liked >= funnel.SEED_POOL_MAX,
    }


# ---------------------------------------------------------------------------
# Memory store (tests / no-pool fallback)


class MemorySourcingStore:
    """Same contract as the Postgres store, backed by process-global dicts."""

    _campaigns: Dict[str, Dict[str, Any]] = {}
    _rate_model: Optional[Dict[str, Any]] = None

    @classmethod
    def reset(cls) -> None:
        cls._campaigns.clear()
        cls._rate_model = None

    def _bucket(self, campaign_id: str) -> Dict[str, Any]:
        return self._campaigns.setdefault(campaign_id, {"session": None, "candidates": {}})

    # -- session --
    async def load_session(self, campaign_id: str) -> Optional[Dict[str, Any]]:
        data = self._bucket(campaign_id)["session"]
        return json.loads(json.dumps(data)) if data is not None else None

    async def save_session(self, campaign_id: str, data: Dict[str, Any]) -> None:
        self._bucket(campaign_id)["session"] = json.loads(json.dumps(data))

    # -- rate model --
    async def get_rate_model(self) -> Dict[str, Any]:
        if MemorySourcingStore._rate_model is None:
            MemorySourcingStore._rate_model = funnel.default_rate_model()
        return json.loads(json.dumps(MemorySourcingStore._rate_model))

    async def save_rate_model(self, data: Dict[str, Any]) -> None:
        MemorySourcingStore._rate_model = json.loads(json.dumps(data))

    # -- candidates --
    async def insert_candidates(
        self, campaign_id: str, rows: List[Dict[str, Any]]
    ) -> Dict[str, Any]:
        bucket = self._bucket(campaign_id)["candidates"]
        added: List[Dict[str, Any]] = []
        duplicates = 0
        for row in rows:
            key = _candidate_key(row["platform"], row["canonical_handle"])
            if key in bucket:
                duplicates += 1
                continue
            bucket[key] = dict(row)
            added.append(dict(row))
        return {"added": added, "duplicates": duplicates}

    async def fetch_candidates(self, campaign_id: str, **where: Any) -> List[Dict[str, Any]]:
        rows = list(self._bucket(campaign_id)["candidates"].values())
        for field, value in where.items():
            rows = [r for r in rows if r.get(field) == value]
        return [dict(r) for r in rows]

    async def update_candidates(
        self,
        campaign_id: str,
        keys: List[Tuple[str, str]],
        fields: Dict[str, Any],
    ) -> int:
        bucket = self._bucket(campaign_id)["candidates"]
        n = 0
        for platform, canonical in keys:
            row = bucket.get((platform.lower(), canonical))
            if row is not None:
                row.update(fields)
                n += 1
        return n

    async def upsert_influencer(self, row: Dict[str, Any]) -> None:
        """Memory store keeps influencer data inside the candidate payload."""
        return None

    async def set_swipe(self, campaign_id: str, platform: str, handle: str, decision: str) -> bool:
        """Test helper mirroring the web swipe API (tools never call this)."""
        bucket = self._bucket(campaign_id)["candidates"]
        row = bucket.get(_candidate_key(platform, handle))
        if row is None:
            return False
        row["swipe"] = decision
        row["swipe_processed"] = False
        return True


# ---------------------------------------------------------------------------
# Postgres store


DDL = """
CREATE TABLE IF NOT EXISTS sourcing_sessions (
    campaign_id TEXT PRIMARY KEY,
    data        JSONB NOT NULL,
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS sourcing_candidates (
    id               UUID PRIMARY KEY,
    campaign_id      TEXT NOT NULL,
    platform         TEXT NOT NULL,
    handle           TEXT NOT NULL,
    canonical_handle TEXT NOT NULL,
    source           TEXT NOT NULL,
    lane             TEXT NOT NULL DEFAULT 'seed',
    status           TEXT NOT NULL DEFAULT 'fetched',
    swipe            TEXT NOT NULL DEFAULT 'pending',
    swipe_processed  BOOLEAN NOT NULL DEFAULT FALSE,
    email_status     TEXT NOT NULL DEFAULT 'unknown',
    email            TEXT,
    followers        INTEGER NOT NULL DEFAULT 0,
    engagement_rate  DOUBLE PRECISION NOT NULL DEFAULT 0,
    tags             JSONB NOT NULL DEFAULT '[]'::jsonb,
    payload          JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (campaign_id, platform, canonical_handle)
);
CREATE INDEX IF NOT EXISTS sourcing_candidates_campaign_idx
    ON sourcing_candidates (campaign_id, status, swipe);
CREATE INDEX IF NOT EXISTS sourcing_candidates_campaign_lane_idx
    ON sourcing_candidates (campaign_id, lane, status, swipe);
CREATE TABLE IF NOT EXISTS sourcing_rate_models (
    id         INTEGER PRIMARY KEY,
    data       JSONB NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE sourcing_candidates ADD COLUMN IF NOT EXISTS lane TEXT NOT NULL DEFAULT 'seed';
UPDATE sourcing_candidates SET lane = 'outreach' WHERE source LIKE 'lookalike:%' AND lane = 'seed';
"""

_CANDIDATE_COLS = (
    "platform, handle, canonical_handle, source, lane, status, swipe, swipe_processed, "
    "email_status, email, followers, engagement_rate, tags, payload"
)


def _row_to_dict(record: Any) -> Dict[str, Any]:
    out = dict(record)
    for col in ("tags", "payload"):
        if isinstance(out.get(col), str):
            out[col] = json.loads(out[col])
    return out


class PostgresSourcingStore:
    def __init__(self, pool: Any) -> None:
        self._pool = pool

    async def ensure_schema(self) -> None:
        async with self._pool.acquire() as conn:
            await conn.execute(DDL)

    # -- session --
    async def load_session(self, campaign_id: str) -> Optional[Dict[str, Any]]:
        async with self._pool.acquire() as conn:
            row = await conn.fetchrow(
                "SELECT data FROM sourcing_sessions WHERE campaign_id = $1", campaign_id
            )
        if row is None:
            return None
        data = row["data"]
        return json.loads(data) if isinstance(data, str) else data

    async def save_session(self, campaign_id: str, data: Dict[str, Any]) -> None:
        async with self._pool.acquire() as conn:
            await conn.execute(
                "INSERT INTO sourcing_sessions (campaign_id, data, updated_at) "
                "VALUES ($1, $2::jsonb, now()) "
                "ON CONFLICT (campaign_id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()",
                campaign_id,
                json.dumps(data, ensure_ascii=False),
            )

    # -- rate model --
    async def get_rate_model(self) -> Dict[str, Any]:
        async with self._pool.acquire() as conn:
            row = await conn.fetchrow("SELECT data FROM sourcing_rate_models WHERE id = 1")
        if row is None:
            model = funnel.default_rate_model()
            await self.save_rate_model(model)
            return model
        data = row["data"]
        return json.loads(data) if isinstance(data, str) else data

    async def save_rate_model(self, data: Dict[str, Any]) -> None:
        async with self._pool.acquire() as conn:
            await conn.execute(
                "INSERT INTO sourcing_rate_models (id, data, updated_at) "
                "VALUES (1, $1::jsonb, now()) "
                "ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()",
                json.dumps(data, ensure_ascii=False),
            )

    # -- candidates --
    async def insert_candidates(
        self, campaign_id: str, rows: List[Dict[str, Any]]
    ) -> Dict[str, Any]:
        """The whole batch in one statement.

        A row per round trip is free against a local socket and about 75ms
        against the Supabase pooler, so a board of a few hundred candidates
        spent most of a minute on latency alone. The arrays go over once and
        Postgres does the loop.
        """
        if not rows:
            return {"added": [], "duplicates": 0}

        # A repeat inside one batch used to conflict with the row the loop had
        # just written. Collapsing it here keeps that count while the write
        # stays a single statement.
        staged: List[Dict[str, Any]] = []
        batch_seen: set[Tuple[str, str]] = set()
        duplicates = 0
        for row in rows:
            key = (row["platform"], row["canonical_handle"])
            if key in batch_seen:
                duplicates += 1
                continue
            batch_seen.add(key)
            staged.append(row)

        async with self._pool.acquire() as conn:
            written = await conn.fetch(
                f"INSERT INTO sourcing_candidates (id, campaign_id, {_CANDIDATE_COLS}) "
                "SELECT u.id, $1, u.platform, u.handle, u.canonical_handle, u.source, "
                "       u.lane, u.status, u.swipe, u.swipe_processed, u.email_status, "
                "       u.email, u.followers, u.engagement_rate, u.tags, u.payload "
                "FROM unnest($2::uuid[], $3::text[], $4::text[], $5::text[], $6::text[], "
                "            $7::text[], $8::text[], $9::text[], $10::boolean[], "
                "            $11::text[], $12::text[], $13::int[], "
                "            $14::double precision[], $15::jsonb[], $16::jsonb[]) "
                "  AS u(id, platform, handle, canonical_handle, source, lane, status, "
                "       swipe, swipe_processed, email_status, email, followers, "
                "       engagement_rate, tags, payload) "
                "ON CONFLICT (campaign_id, platform, canonical_handle) DO NOTHING "
                "RETURNING platform, canonical_handle",
                campaign_id,
                [str(uuid.uuid4()) for _ in staged],
                [r["platform"] for r in staged],
                [r["handle"] for r in staged],
                [r["canonical_handle"] for r in staged],
                [r["source"] for r in staged],
                [r.get("lane", LANE_SEED) for r in staged],
                [r["status"] for r in staged],
                [r["swipe"] for r in staged],
                [r["swipe_processed"] for r in staged],
                [r["email_status"] for r in staged],
                [r["email"] for r in staged],
                [r["followers"] for r in staged],
                [r["engagement_rate"] for r in staged],
                [json.dumps(r["tags"], ensure_ascii=False) for r in staged],
                [json.dumps(r["payload"], ensure_ascii=False) for r in staged],
            )
        inserted = {(r["platform"], r["canonical_handle"]) for r in written}
        added = [
            dict(r)
            for r in staged
            if (r["platform"], r["canonical_handle"]) in inserted
        ]
        duplicates += len(staged) - len(added)
        return {"added": added, "duplicates": duplicates}

    async def fetch_candidates(self, campaign_id: str, **where: Any) -> List[Dict[str, Any]]:
        clauses = ["campaign_id = $1"]
        params: List[Any] = [campaign_id]
        for field, value in where.items():
            if field not in {
                "status",
                "swipe",
                "swipe_processed",
                "email_status",
                "source",
                "platform",
                "lane",
            }:
                raise ValueError(f"unsupported candidate filter: {field}")
            params.append(value)
            clauses.append(f"{field} = ${len(params)}")
        sql = (
            f"SELECT {_CANDIDATE_COLS} FROM sourcing_candidates "
            f"WHERE {' AND '.join(clauses)} ORDER BY created_at"
        )
        async with self._pool.acquire() as conn:
            records = await conn.fetch(sql, *params)
        return [_row_to_dict(r) for r in records]

    async def update_candidates(
        self,
        campaign_id: str,
        keys: List[Tuple[str, str]],
        fields: Dict[str, Any],
    ) -> int:
        if not keys or not fields:
            return 0
        sets: List[str] = []
        params: List[Any] = [campaign_id]
        for field, value in fields.items():
            if field not in {"status", "swipe", "swipe_processed", "email_status", "email"}:
                raise ValueError(f"unsupported candidate update: {field}")
            params.append(value)
            sets.append(f"{field} = ${len(params)}")
        async with self._pool.acquire() as conn:
            touched = await conn.fetch(
                f"UPDATE sourcing_candidates SET {', '.join(sets)} "
                f"WHERE campaign_id = $1 AND (platform, canonical_handle) IN "
                f"(SELECT * FROM unnest(${len(params) + 1}::text[], "
                f"                      ${len(params) + 2}::text[])) "
                f"RETURNING 1",
                *params,
                [p.lower() for p, _ in keys],
                [c for _, c in keys],
            )
        return len(touched)

    async def upsert_influencer(self, row: Dict[str, Any]) -> None:
        """Insert/refresh the shared ``influencers`` profile. Existing emails
        are never overwritten (COALESCE keeps the old value)."""
        async with self._pool.acquire() as conn:
            await conn.execute(
                "INSERT INTO influencers (id, platform, handle, name, email, followers, "
                "engagement_rate, niche, created_at, updated_at) "
                "VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, $8, now(), now()) "
                "ON CONFLICT (platform, handle) DO UPDATE SET "
                "followers = GREATEST(influencers.followers, EXCLUDED.followers), "
                "email = COALESCE(influencers.email, EXCLUDED.email), "
                "updated_at = now()",
                str(uuid.uuid4()),
                row["platform"],
                row["handle"],
                row.get("name"),
                row.get("email"),
                int(row.get("followers") or 0),
                row.get("engagement_rate"),
                list(row.get("tags") or []),
            )


def select_store(ctx: Any) -> Any:
    """Postgres when Ascent has a live pool bound; memory otherwise."""
    pool = getattr(getattr(ctx, "store", None), "pool", None)
    if pool is not None:
        return PostgresSourcingStore(pool)
    return MemorySourcingStore()


# ---------------------------------------------------------------------------
# Brief access (read-only) — the creator-campaign plugin owns the brief; we
# only need to read the final one to map its criteria.

_UUID_RE = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", re.IGNORECASE)


def _brief_file_ids(campaign_id: str) -> List[str]:
    """creator-campaign derives session ids as ``session-<first 16 chars>``
    and sanitizes; try the raw id and that shape."""
    ids = [campaign_id]
    if campaign_id.startswith("session-"):
        tail = campaign_id[len("session-"):]
        ids.append("session-" + re.sub(r"[^A-Za-z0-9._-]+", "-", tail[:16]).strip("-."))
    return list(dict.fromkeys(i for i in ids if i))


async def campaign_stage(store: Any, campaign_id: str) -> Optional[str]:
    """``campaigns.stage``, or None when there is no Postgres row to read."""
    if not (isinstance(store, PostgresSourcingStore) and _UUID_RE.match(campaign_id)):
        return None
    async with store._pool.acquire() as conn:  # noqa: SLF001 - same plugin
        stage = await conn.fetchval("SELECT stage FROM campaigns WHERE id = $1::uuid", campaign_id)
    return str(stage) if stage is not None else None


def _included_campaign_ids(roster_raw: Any) -> Optional[set]:
    """None when the brief has not chosen: every other campaign stays blocked.

    A saved list only lifts the campaigns marked include. Campaigns that
    appear later are still blocked.
    """
    if roster_raw in (None, ""):
        return None
    if isinstance(roster_raw, str):
        try:
            roster_raw = json.loads(roster_raw)
        except json.JSONDecodeError:
            return None
    if not isinstance(roster_raw, list):
        return None
    included = set()
    for item in roster_raw:
        if isinstance(item, dict) and str(item.get("mode") or "") == "include" and item.get("id"):
            included.add(str(item["id"]))
    return included


def blocked_handles(roster_raw: Any, campaigns: Mapping[str, Iterable[str]]) -> set[str]:
    """Handles that must not be picked for this campaign.

    ``campaigns`` maps every other campaign of this brand to the handles
    already on it (board or candidate list). A missing roster blocks all of
    them. A saved roster only lifts campaigns marked include. A person who is
    also still on a blocked campaign stays blocked.
    """
    included = _included_campaign_ids(roster_raw)
    blocked: set[str] = set()
    for campaign_id, handles in campaigns.items():
        if included is not None and str(campaign_id) in included:
            continue
        for handle in handles:
            text = canonical_handle(str(handle or ""))
            if text:
                blocked.add(text)
    return blocked


def omit_blocked(rows: Iterable[Mapping[str, Any]], blocked: Iterable[str], *, handle_key: str = "handle") -> List[Dict[str, Any]]:
    """Drop rows whose handle is already taken by a blocked campaign."""
    taken = {canonical_handle(str(handle or "")) for handle in blocked}
    taken.discard("")
    if not taken:
        return [dict(row) for row in rows]
    return [
        dict(row)
        for row in rows
        if canonical_handle(str(row.get(handle_key) or "")) not in taken
    ]


async def handles_blocked_by_other_campaigns(store: Any, campaign_id: str) -> set:
    """TikTok handles already on this brand's other campaigns.

    The brief's ``roster_campaigns`` can mark a campaign include, which
    lifts that block. Absent, every other campaign of the brand is blocked.
    """
    if not (isinstance(store, PostgresSourcingStore) and _UUID_RE.match(campaign_id)):
        return set()
    brief = await load_brief(store, campaign_id)
    fields = (brief or {}).get("fields") or {}
    async with store._pool.acquire() as conn:  # noqa: SLF001 - same plugin
        others = await conn.fetch(
            """
            SELECT id::text AS id FROM campaigns
            WHERE brand_id = (SELECT brand_id FROM campaigns WHERE id = $1::uuid)
              AND id <> $1::uuid
            """,
            campaign_id,
        )
        other_ids = [row["id"] for row in others]
        if not other_ids:
            return set()
        rows = await conn.fetch(
            """
            SELECT ci.campaign_id::text AS campaign_id, i.handle AS handle
            FROM campaign_influencers ci
            JOIN influencers i ON i.id = ci.influencer_id
            WHERE ci.campaign_id = ANY($1::uuid[])
              AND i.platform = 'tiktok'
            UNION
            SELECT campaign_id, canonical_handle AS handle
            FROM sourcing_candidates
            WHERE campaign_id = ANY($2::text[])
              AND platform = 'tiktok'
            """,
            other_ids,
            other_ids,
        )
    by_campaign: Dict[str, List[str]] = {}
    for row in rows:
        if row["handle"]:
            by_campaign.setdefault(row["campaign_id"], []).append(row["handle"])
    return blocked_handles(fields.get("roster_campaigns"), by_campaign)


async def load_brief(store: Any, campaign_id: str) -> Optional[Dict[str, Any]]:
    """The raw brief dict (``fields`` / ``criteria`` / ``status`` …) or None.

    Postgres ``campaign_briefs.intake`` when the store is Postgres-backed and
    the id is a real campaign uuid; otherwise the file store the
    creator-campaign plugin writes under ``<HERMES_HOME>/campaigns``.
    """
    if isinstance(store, PostgresSourcingStore) and _UUID_RE.match(campaign_id):
        async with store._pool.acquire() as conn:  # noqa: SLF001 - same plugin
            row = await conn.fetchrow(
                "SELECT intake FROM campaign_briefs WHERE campaign_id = $1::uuid", campaign_id
            )
        if row is not None and row["intake"] is not None:
            raw = row["intake"]
            if isinstance(raw, str):
                try:
                    raw = json.loads(raw)
                except json.JSONDecodeError:
                    raw = None
            if isinstance(raw, dict):
                return raw
    try:
        from hermes_constants import get_hermes_home
    except ImportError:
        return None
    base = get_hermes_home() / "campaigns"
    for cid in _brief_file_ids(campaign_id):
        path = base / f"{cid}.json"
        if not path.exists():
            continue
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            continue
        if isinstance(data, dict):
            return data
    return None
