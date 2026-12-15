"""influencers.club client for sourcing: discovery, similar creators, enrichment.

``SOURCING_MODE=mock`` (default) uses :class:`MockSourcingClient` — fully
deterministic fixtures generated from a hash of the request, so the same
filter always yields the same creators (which is exactly how duplicate
handling gets exercised) and enrichment finds an email for ~60% of handles.
``SOURCING_MODE=live`` + ``INFLUENCERS_CLUB_API_KEY`` switches to httpx calls
against the IC dashboard API (discovery, similar, enrichment). Similar and
enrichment paths are configurable via env until confirmed against the live
account.

Everything returned goes through :func:`normalize_creator` — one common shape
for the store, regardless of source.
"""

from __future__ import annotations

import hashlib
import json
import os
from typing import Any, Dict, List, Optional

IC_BASE = "https://api-dashboard.influencers.club"
_DISCOVERY_PATH = "/public/v1/discovery/"
_LOCATIONS_PATH = "/public/v1/discovery/classifier/locations/{platform}/"
_SIMILAR_PATH = os.environ.get("IC_SIMILAR_PATH", "/public/v1/discovery/creators/similar/")
# Profile tier: validated email + identity at 0.2 credits (vs 1.0 for full).
_ENRICH_PATH = os.environ.get("IC_ENRICH_PATH", "/public/v1/creators/enrich/handle/profile/")

#: rough IC billing constants surfaced in session.creditsUsed
CREDIT_PER_DISCOVERY_RESULT = 0.01
CREDIT_PER_ENRICHMENT = 0.2
#: a ``limit=1`` count probe — IC's billing floor for one discovery call.
CREDIT_PER_PROBE = 0.01


class ICError(RuntimeError):
    def __init__(self, status: int, message: str) -> None:
        super().__init__(f"{status}: {message}")
        self.status = status
        self.message = message


def enrichment_enabled() -> bool:
    """Live email enrichment costs ~1 credit/creator — opt-in only."""
    return os.environ.get("SOURCING_ENRICH", "off").lower() in ("live", "on", "1")


def normalize_creator(raw: Dict[str, Any], platform: str) -> Dict[str, Any]:
    # Live discovery nests the useful fields under "profile"
    # ({user_id, profile: {username, followers, engagement_percent, ...}}).
    profile = raw.get("profile")
    src = {**raw, **profile} if isinstance(profile, dict) else raw
    handle = str(
        src.get("handle") or src.get("username") or src.get("profile_name") or ""
    ).strip()
    followers = src.get("followers", src.get("follower_count", src.get("number_of_followers", 0)))
    if "engagement_rate" in src:
        er = float(src.get("engagement_rate") or 0.0)
    else:
        # IC reports percent (0.98 == 0.98%); store the fraction.
        er = float(src.get("engagement_percent") or 0.0) / 100.0
    tags = src.get("tags") or src.get("categories") or src.get("niche") or []
    return {
        "platform": platform,
        "handle": handle,
        "name": src.get("full_name") or src.get("name"),
        "followers": int(followers or 0),
        "engagement_rate": er,
        "tags": [str(t) for t in tags][:6],
        "payload": raw,
    }


# ---------------------------------------------------------------------------
# Mock


_TAG_SETS = (
    ["beauty", "skincare"],
    ["beauty", "review"],
    ["lifestyle", "vlog"],
    ["fitness", "wellness"],
    ["dance", "music"],
    ["food", "recipe"],
    ["fashion", "haul"],
    ["tech", "review"],
)


def _digest(*parts: Any) -> bytes:
    return hashlib.sha256(":".join(str(p) for p in parts).encode()).digest()


def _filter_token(filters: Dict[str, Any]) -> str:
    """Stable fingerprint of a filter, values included.

    Keyword combinations differ only in their values, so a fixture that
    hashed key names alone would hand every combination the same creators
    and make combination scoring meaningless in tests.
    """
    return json.dumps(filters, sort_keys=True, ensure_ascii=False, default=str)


class MockSourcingClient:
    """Deterministic fixture client, $0.

    ``script`` entries (optional) are consumed per call: an Exception is
    raised, a list/dict is returned verbatim. Without a script, creators are
    derived from a hash of the request so results are stable across calls.
    """

    mode = "mock"

    def __init__(
        self,
        script: Optional[List[Any]] = None,
        seed: int = 0,
        counts: Optional[List[Any]] = None,
    ) -> None:
        self._script = list(script or [])
        self._counts = list(counts or [])
        self._seed = seed
        self.calls: List[Dict[str, Any]] = []

    def _pop_script(self) -> Any:
        if not self._script:
            return None
        entry = self._script.pop(0)
        if isinstance(entry, Exception):
            raise entry
        return entry

    async def count(self, platform: str, filters: Dict[str, Any]) -> Optional[int]:
        """Pool size for ``filters``. ``counts`` script entries (int or
        Exception) are consumed first; otherwise a stable hash-derived total
        that shrinks as more filters are added — always inside the healthy
        window so the default probe loop is a no-op."""
        self.calls.append({"op": "count", "platform": platform, "filters": filters})
        if self._counts:
            entry = self._counts.pop(0)
            if isinstance(entry, Exception):
                raise entry
            return entry
        d = _digest(self._seed, "count", platform, _filter_token(filters))
        return 200 + int.from_bytes(d[:2], "big") % 2_000

    def _creator(self, platform: str, token: str, band: tuple[int, int]) -> Dict[str, Any]:
        d = _digest(self._seed, platform, token)
        lo, hi = band
        followers = lo + int.from_bytes(d[1:4], "big") % max(1, hi - lo)
        return {
            "handle": f"{token}",
            "full_name": token.replace("_", " ").title(),
            "followers": followers,
            "engagement_rate": round(1.0 + (d[4] / 255) * 7.0, 2),
            "tags": _TAG_SETS[d[5] % len(_TAG_SETS)],
        }

    async def search(
        self, platform: str, filters: Dict[str, Any], *, limit: int, page: int = 0
    ) -> List[Dict[str, Any]]:
        self.calls.append({"op": "search", "platform": platform, "filters": filters, "limit": limit, "page": page})
        scripted = self._pop_script()
        if scripted is not None:
            return scripted
        base = _digest(self._seed, platform, _filter_token(filters))
        band_f = filters.get("number_of_followers") or {}
        band = (int(band_f.get("min", 1_000)), int(band_f.get("max", 100_000)))
        return [
            self._creator(platform, f"{platform[:2]}_{base[:3].hex()}_{page * limit + i:03d}", band)
            for i in range(limit)
        ]

    async def similar(
        self, platform: str, seed_handle: str, *, limit: int, page: int = 0
    ) -> List[Dict[str, Any]]:
        self.calls.append(
            {"op": "similar", "platform": platform, "seed": seed_handle, "limit": limit, "page": page}
        )
        scripted = self._pop_script()
        if scripted is not None:
            return scripted
        out: List[Dict[str, Any]] = []
        for i in range(page * limit, page * limit + limit):
            # Every 4th lookalike collides with a plain-search handle so the
            # dedupe path always has real duplicates to chew on.
            if i % 4 == 3:
                token = f"{platform[:2]}_{_digest(self._seed, platform, 'overlap')[:3].hex()}_{i:03d}"
            else:
                token = f"{seed_handle}_alike_{i:02d}"
            out.append(self._creator(platform, token, (2_000, 200_000)))
        return out

    async def locations(self, platform: str, search: str) -> List[str]:
        """Every name is its own dictionary entry, so mock briefs keep their places."""
        self.calls.append({"op": "locations", "platform": platform, "search": search})
        return [search]

    async def enrich(self, platform: str, handle: str) -> Dict[str, Any]:
        self.calls.append({"op": "enrich", "platform": platform, "handle": handle})
        scripted = self._pop_script()
        if scripted is not None:
            return scripted
        d = _digest(self._seed, "email", platform, handle)
        if d[0] < 153:  # ~60% found
            return {"email": f"{handle.replace('.', '_')}@creators.example.com"}
        return {"email": None}


# ---------------------------------------------------------------------------
# Live


def _rows(body: Any) -> List[Dict[str, Any]]:
    """Creator rows from a live response — IC discovery uses ``accounts``."""
    if not isinstance(body, dict):
        return []
    rows = body.get("accounts") or body.get("data") or body.get("results") or body.get("creators") or []
    return rows if isinstance(rows, list) else []


class LiveSourcingClient:
    mode = "live"

    def __init__(self, api_key: str, *, base_url: str = IC_BASE, timeout: float = 45.0, transport: Any = None) -> None:
        self._api_key = api_key
        self._base_url = base_url.rstrip("/")
        self._timeout = timeout
        self._transport = transport

    async def _request(self, method: str, path: str, **kwargs: Any) -> Any:
        import httpx

        try:
            async with httpx.AsyncClient(transport=self._transport, timeout=self._timeout) as client:
                resp = await client.request(
                    method,
                    f"{self._base_url}{path}",
                    headers={
                        "authorization": f"Bearer {self._api_key}",
                        "content-type": "application/json",
                    },
                    **kwargs,
                )
        except httpx.HTTPError as exc:
            raise ICError(502, f"influencers.club request failed: {exc}") from exc
        if resp.status_code >= 400:
            raise ICError(resp.status_code, resp.text[:300])
        return resp.json()

    async def _post(self, path: str, payload: Dict[str, Any]) -> Any:
        return await self._request("POST", path, json=payload)

    async def locations(self, platform: str, search: str) -> List[str]:
        """Dictionary entries matching ``search`` (free). ``location`` accepts
        these exact strings only — anything else matches nobody."""
        body = await self._request(
            "GET", _LOCATIONS_PATH.format(platform=platform), params={"search": search, "limit": 20}
        )
        if isinstance(body, dict):
            body = body.get("locations") or body.get("results") or body.get("data") or body.get("items")
        out: List[str] = []
        for row in body if isinstance(body, list) else []:
            if isinstance(row, dict):
                row = row.get("name") or row.get("location") or row.get("value")
            if isinstance(row, str) and row.strip():
                out.append(row.strip())
        return out

    async def search(
        self, platform: str, filters: Dict[str, Any], *, limit: int, page: int = 0
    ) -> List[Dict[str, Any]]:
        body = await self._post(
            _DISCOVERY_PATH,
            {"platform": platform, "paging": {"limit": limit, "page": page}, "filters": filters},
        )
        return _rows(body)

    async def count(self, platform: str, filters: Dict[str, Any]) -> Optional[int]:
        """Pool size: ``limit=1`` discovery call (0.01 credit), only ``total``
        is read. ``None`` when the response carries no total."""
        body = await self._post(
            _DISCOVERY_PATH,
            {"platform": platform, "paging": {"limit": 1, "page": 0}, "filters": filters},
        )
        if not isinstance(body, dict):
            return None
        total = body.get("total", body.get("total_count"))
        return int(total) if isinstance(total, (int, float)) else None

    async def similar(
        self, platform: str, seed_handle: str, *, limit: int, page: int = 0
    ) -> List[Dict[str, Any]]:
        # Documented shape: reference creator via filter_key/filter_value.
        body = await self._post(
            _SIMILAR_PATH,
            {
                "platform": platform,
                "filter_key": "username",
                "filter_value": seed_handle,
                "paging": {"limit": limit, "page": page},
            },
        )
        return _rows(body)

    async def enrich(self, platform: str, handle: str) -> Dict[str, Any]:
        body = await self._post(_ENRICH_PATH, {"platform": platform, "handle": handle})
        result = body.get("result") if isinstance(body.get("result"), dict) else {}
        email = (
            body.get("email")
            or (body.get("data") or {}).get("email")
            or result.get("email")
        )
        return {"email": email or None, "raw": body, "email_type": result.get("email_type")}


def make_client(*, script: Optional[List[Any]] = None) -> Any:
    """Mock unless ``SOURCING_MODE=live`` AND an IC key exists."""
    if os.environ.get("SOURCING_MODE", "mock").lower() == "live":
        key = os.environ.get("INFLUENCERS_CLUB_API_KEY")
        if key:
            return LiveSourcingClient(key)
    return MockSourcingClient(script=script)
