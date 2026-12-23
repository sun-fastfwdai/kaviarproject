"""In-memory graph store + a scripted TikHub transport (no Postgres, no network).

``MemoryGraphStore`` mirrors ``PgGraphStore``'s method set and reuses its shared
derivations (``page_stat``, ``candidate_view``) so the numbers the model reads
in tests are produced by the same code that produces them in production.
"""

from __future__ import annotations

import json
import uuid
from typing import Any

from ascent.graph.classify import classify
from ascent.graph.store import (
    MIN_RATED_SEED_ACCOUNTS,
    US_METROS,
    AccountRow,
    PageStat,
    SeedState,
    account_geo,
    candidate_view,
    engagement_metrics,
    page_stat,
    seed_score,
)
from ascent.graph.tikhub import PAGE_SIZE, Profile, RawAccount


def sec_uid_for(username: str) -> str:
    """Stand-in for TikTok's opaque id, derived so tests can talk in handles."""
    return f"sec-{username}"


class MemoryGraphStore:
    def __init__(self) -> None:
        self.accounts: dict[str, dict[str, Any]] = {}
        self.edges: set[tuple[str, str]] = set()
        self.seeds: dict[str, SeedState] = {}
        self.page_stats: dict[tuple[str, int], PageStat] = {}
        self.runs: dict[str, dict[str, Any]] = {}

    # -- runs ---------------------------------------------------------------

    async def create_run(self, goal: str, max_requests: int) -> str:
        run_id = str(uuid.uuid4())
        self.runs[run_id] = {
            "goal": goal,
            "max_requests": max_requests,
            "requests_used": 0,
            "status": "running",
        }
        return run_id

    async def finish_run(
        self, run_id: str, *, requests_used: int, seeds_expanded: int, exit_reason: str, note: str
    ) -> None:
        self.runs.setdefault(run_id, {}).update(
            requests_used=requests_used,
            seeds_expanded=seeds_expanded,
            status="done",
            exit_reason=exit_reason,
            note=note,
        )

    # -- reads --------------------------------------------------------------

    async def counts(self) -> dict[str, Any]:
        rows = list(self.accounts.values())
        by_metro: dict[str, int] = {}
        for r in rows:
            if r["metro"]:
                by_metro[r["metro"]] = by_metro.get(r["metro"], 0) + 1
        def _us(r: dict[str, Any]) -> bool:
            return r["metro"] in US_METROS or (not r["metro"] and r.get("region") == "US")

        return {
            "total": len(rows),
            "ugc": sum(1 for r in rows if r["is_ugc"]),
            "beauty": sum(1 for r in rows if r["is_beauty"]),
            "with_email": sum(1 for r in rows if r["email"]),
            "us": sum(1 for r in rows if _us(r)),
            "by_metro": by_metro,
            "seeds_expanded": sum(1 for s in self.seeds.values() if s.status == "expanded"),
            "seeds_locked": sum(1 for s in self.seeds.values() if s.status == "locked"),
            "seeds_in_progress": sum(1 for s in self.seeds.values() if s.status == "in_progress"),
        }

    async def seed_state(self, username: str) -> SeedState | None:
        return self.seeds.get(username)

    async def sec_uid(self, username: str) -> str | None:
        return (self.accounts.get(username) or {}).get("sec_uid")

    async def save_profile(
        self,
        username: str,
        *,
        sec_uid: str,
        following: int | None,
        followers: int,
        bio_link: str | None = None,
    ) -> None:
        row = self.accounts.get(username)
        if row is None:
            return
        row["sec_uid"] = sec_uid or row.get("sec_uid")
        if following is not None:
            row["following"] = following
        if followers > 0:
            row["followers"] = followers
        if bio_link:
            row["bio_link"] = bio_link

    async def apply_location(
        self,
        username: str,
        *,
        city: str | None,
        metro: str,
        bio_link: str | None = None,
    ) -> None:
        await self.apply_bio_enrichment(
            username, city=city, metro=metro, topics=None, bio_link=bio_link
        )

    async def apply_bio_enrichment(
        self,
        username: str,
        *,
        city: str | None = None,
        metro: str | None = None,
        topics: list[str] | None = None,
        bio_link: str | None = None,
    ) -> None:
        row = self.accounts.get(username)
        if row is None:
            return
        if metro and not row.get("metro"):
            row["city"] = city or row.get("city")
            row["metro"] = metro
        if bio_link:
            row["bio_link"] = bio_link
        if topics:
            existing = row.get("topics") or "[]"
            if isinstance(existing, str):
                existing = json.loads(existing)
            merged = sorted(set(existing) | set(topics))
            row["topics"] = json.dumps(merged)
        row["bio_enriched_at"] = row.get("bio_enriched_at") or True

    async def mark_bio_enrich_attempted(self, usernames: list[str]) -> None:
        for u in usernames:
            row = self.accounts.get(u)
            if row is not None and not row.get("bio_enriched_at"):
                row["bio_enriched_at"] = True

    async def pending_bio_enrich(self, *, limit: int = 200) -> list[dict[str, Any]]:
        rows = []
        for r in self.accounts.values():
            if r.get("metro"):
                continue
            if r.get("bio_enriched_at"):
                continue
            if not (r.get("bio") or "").strip():
                continue
            rows.append(
                {"username": r["username"], "name": r.get("name") or "", "bio": r.get("bio") or ""}
            )
        return rows[:limit]

    async def in_progress_seed(self) -> SeedState | None:
        for state in self.seeds.values():
            if state.status == "in_progress":
                return state
        return None

    async def recent_seeds(self, limit: int = 10) -> list[dict[str, Any]]:
        return [
            {
                "username": s.username,
                "status": s.status,
                "pages_done": s.pages_done,
                "accounts_seen": s.accounts_seen,
                "accounts_new": s.accounts_new,
                "note": s.note,
            }
            for s in list(self.seeds.values())[-limit:]
        ]

    async def candidates(
        self,
        *,
        niche: str | None = None,
        limit: int = 20,
        min_followers: int = 0,
        max_followers: int = 0,
        max_following: int = 0,
        sort: str = "quality",
    ) -> list[dict[str, Any]]:
        rows = [
            r
            for r in self.accounts.values()
            if r["expanded_at"] is None
            and r["username"] not in self.seeds
            and not r["private"]
            and (r["following"] is None or r["following"] > 0)
        ]
        # UGC or a beauty creator; a beauty business is never a seed.
        if niche == "both":
            rows = [
                r for r in rows if r["is_ugc"] and r["is_beauty"] and not r["is_beauty_business"]
            ]
        elif niche == "ugc":
            rows = [r for r in rows if r["is_ugc"]]
        elif niche == "beauty":
            rows = [r for r in rows if r["is_beauty"] and not r["is_beauty_business"]]
        else:
            rows = [
                r for r in rows if r["is_ugc"] or (r["is_beauty"] and not r["is_beauty_business"])
            ]
        if min_followers:
            rows = [r for r in rows if r["followers"] >= min_followers]
        if max_followers:
            rows = [r for r in rows if r["followers"] <= max_followers]
        if max_following:
            rows = [
                r
                for r in rows
                if r["following"] is None or r["following"] <= max_following
            ]
        def tiebreak(r: dict[str, Any]) -> tuple[Any, ...]:
            # Sorted with reverse=True, so ascending keys are negated. Under
            # `cheapest` a known cost beats an unknown one, then the shorter list.
            if sort == "cheapest":
                return (r["following"] is not None, -(r["following"] or 0), r["followers"])
            return (r["followers"],)

        rates = self._seed_rates()
        scored = []
        for r in rows:
            listed_by = [seed for seed, followed in self.edges if followed == r["username"]]
            measured = [rates[s] for s in listed_by if s in rates]
            geo = account_geo(r["metro"], r.get("region"))
            scored.append(
                {
                    **r,
                    "indegree": len(listed_by),
                    "rated": len(measured),
                    "rate_sum": sum(measured),
                    "geo": geo,
                    "seed_score": seed_score(
                        rate_sum=sum(measured),
                        rated=len(measured),
                        followers=r["followers"] or 0,
                        geo=geo,
                    ),
                }
            )
        scored.sort(
            key=lambda r: (r["geo"] != "intl", r["seed_score"], *tiebreak(r)),
            reverse=True,
        )
        return [candidate_view(r) for r in scored[:limit]]

    def _seed_rates(self) -> dict[str, float]:
        """Target value per walked seed, falling back to the UGC rate for pages
        stored before target counts existed. Same rule as ``TARGET_VALUE_SQL``."""
        totals: dict[str, list[float]] = {}
        for stat in self.page_stats.values():
            bucket = totals.setdefault(stat.seed, [0, 0.0])
            bucket[0] += stat.n
            bucket[1] += stat.target + 0.5 * stat.target_email
        rates = {}
        for seed, (n, value) in totals.items():
            if n < MIN_RATED_SEED_ACCOUNTS:
                continue
            # A seed whose pages predate target counts has target 0 everywhere;
            # the SQL sees NULL instead and falls back. The in-memory store only
            # holds freshly counted pages, so the target value is the rate.
            rates[seed] = value / n
        return rates

    async def account_is_seedable(self, username: str) -> bool | None:
        row = self.accounts.get(username)
        if row is None:
            return None
        return bool(row["is_ugc"] or (row["is_beauty"] and not row["is_beauty_business"]))

    async def account_is_ugc(self, username: str) -> bool | None:
        row = self.accounts.get(username)
        if row is None:
            return None
        return bool(row["is_ugc"])

    async def page_index_rates(self, limit: int = 20) -> list[dict[str, Any]]:
        by_page: dict[int, list[PageStat]] = {}
        for stat in self.page_stats.values():
            if stat.page_index > 0:  # page 0 is the bulk import, not a walked page
                by_page.setdefault(stat.page_index, []).append(stat)
        out = []
        for page in sorted(by_page)[:limit]:
            stats = by_page[page]
            n = sum(s.n for s in stats)
            out.append(
                {
                    "page": page,
                    "seeds": len(stats),
                    "ugc_rate": round(sum(s.ugc for s in stats) / n, 3) if n else 0.0,
                    "beauty_rate": round(sum(s.beauty for s in stats) / n, 3) if n else 0.0,
                    "new_rate": round(sum(s.new_unique for s in stats) / n, 3) if n else 0.0,
                }
            )
        return out

    # -- writes -------------------------------------------------------------

    async def release_unstarted_seed(self, username: str) -> None:
        state = self.seeds.get(username)
        if (
            state is not None
            and state.status == "in_progress"
            and state.pages_done == 0
            and not state.page_id
        ):
            self.seeds.pop(username, None)

    async def start_seed(self, username: str, run_id: str | None) -> None:
        state = self.seeds.get(username)
        if state is None:
            self.seeds[username] = SeedState(username=username, status="in_progress")
        else:
            state.status = "in_progress"

    async def lock_seed(self, username: str, note: str) -> None:
        self.seeds[username] = SeedState(username=username, status="locked", note=note)

    async def finish_seed(self, username: str, note: str | None = None) -> None:
        state = self.seeds.setdefault(username, SeedState(username=username))
        state.status = "expanded"
        state.page_id = None
        if note:
            state.note = note
        if username in self.accounts:
            self.accounts[username]["expanded_at"] = "now"

    async def commit_page(
        self,
        *,
        seed: str,
        page_index: int,
        rows: list[AccountRow],
        next_page_id: str | None,
        run_id: str | None,
        requests_used: int,
    ) -> PageStat:
        new_usernames = {r.raw.username for r in rows if r.raw.username not in self.accounts}
        for row in rows:
            r, t = row.raw, row.tags
            existing = self.accounts.get(r.username, {})
            if r.followers > 0:
                followers = r.followers
                following = r.following if r.following is not None else existing.get("following")
            else:
                followers = existing.get("followers") or 0
                following = (
                    existing.get("following") if existing.get("following") is not None else r.following
                )
            hpv, er = engagement_metrics(hearts=r.hearts, videos=r.videos, followers=followers)
            self.accounts[r.username] = {
                "username": r.username,
                "name": r.name,
                "bio": r.bio,
                "email": t.email or existing.get("email"),
                "followers": followers,
                "following": following,
                "hearts": r.hearts,
                "videos": r.videos,
                "verified": r.verified,
                "tt_seller": r.tt_seller,
                "private": r.private,
                "sec_uid": r.sec_uid or existing.get("sec_uid"),
                "avatar_url": r.avatar_url or existing.get("avatar_url"),
                "bio_link": r.bio_link or existing.get("bio_link"),
                "hearts_per_video": hpv,
                "engagement_rate": er,
                "is_ugc": t.is_ugc,
                "is_beauty": t.is_beauty,
                "is_beauty_business": t.is_beauty_business,
                "city": t.city or existing.get("city"),
                "metro": t.metro or existing.get("metro"),
                "region": r.region or existing.get("region"),
                "topics": json.dumps(t.topics),
                "found_via_seed": existing.get("found_via_seed", seed),
                "found_via_page": existing.get("found_via_page", page_index),
                "expanded_at": existing.get("expanded_at"),
            }
            self.edges.add((seed, r.username))

        stat = page_stat(seed, page_index, rows, new_usernames)
        self.page_stats[(seed, page_index)] = stat
        state = self.seeds.setdefault(seed, SeedState(username=seed))
        state.page_id = next_page_id
        state.pages_done = page_index
        state.accounts_seen += stat.n
        state.accounts_new += stat.new_unique
        state.status = "in_progress"
        if run_id and run_id in self.runs:
            self.runs[run_id]["requests_used"] = requests_used
        return stat

    async def import_accounts(self, seed: str, rows: list[AccountRow]) -> dict[str, int]:
        await self.start_seed(seed, None)
        stat = await self.commit_page(
            seed=seed, page_index=0, rows=rows, next_page_id=None, run_id=None, requests_used=0
        )
        await self.finish_seed(seed)
        return {"seen": stat.n, "new": stat.new_unique}


# -- TikHub fixtures ---------------------------------------------------------


def account_row(
    username: str,
    *,
    name: str = "",
    bio: str = "",
    followers: int = 5000,
    following: int | None = 400,
    hearts: int = 10000,
    videos: int = 100,
    sec_uid: str = "",
    avatar_url: str = "",
) -> AccountRow:
    """A row as the bulk importer builds it.

    The unknowns the importer leaves behind are all expressible: `following=None`
    for an unknown expansion cost, the default empty `sec_uid` for an account
    that still needs a profile call before it can be walked, and the default
    empty `avatar_url` for a row collected before pictures were kept.
    """
    raw = RawAccount(
        username=username,
        name=name or username,
        bio=bio,
        followers=followers,
        following=following,
        hearts=hearts,
        videos=videos,
        sec_uid=sec_uid,
        avatar_url=avatar_url,
    )
    return AccountRow(raw=raw, tags=classify(raw.name, raw.bio))


def user_item(
    username: str,
    *,
    name: str = "",
    bio: str = "",
    followers: int = 5000,
    following: int = 400,
    hearts: int = 10000,
    videos: int = 100,
    tt_seller: bool = False,
    private: bool = False,
    avatar: bool = True,
    region: str = "",
) -> dict[str, Any]:
    """One entry of a following page, in the API's real shape.

    ``avatar=False`` drops all three picture sizes, which is how TikTok answers
    for some accounts — the parser has to cope rather than assume.
    """
    user: dict[str, Any] = {
        "uniqueId": username,
        "nickname": name or username,
        "signature": bio,
        "verified": False,
        "ttSeller": tt_seller,
        "privateAccount": private,
        "secUid": sec_uid_for(username),
    }
    if region:
        user["region"] = region
    if avatar:
        user["avatarLarger"] = f"https://p16.tiktokcdn.com/{username}~1080x1080.jpeg"
        user["avatarMedium"] = f"https://p16.tiktokcdn.com/{username}~720x720.jpeg"
        user["avatarThumb"] = f"https://p16.tiktokcdn.com/{username}~100x100.jpeg"
    return {
        "user": user,
        "stats": {
            "followerCount": followers,
            "followingCount": following,
            "heartCount": hearts,
            "videoCount": videos,
            "diggCount": 0,
            "friendCount": 0,
        },
    }


def following_payload(items: list[dict[str, Any]], next_page_id: str | None) -> dict[str, Any]:
    return {
        "data": {
            "userList": items,
            "hasMore": bool(next_page_id),
            "minCursor": next_page_id,
            "statusCode": 0,
        }
    }


def locked_payload() -> dict[str, Any]:
    """How a hidden following list really arrives: a billed 200, not an error."""
    return {"data": {"userList": [], "hasMore": False, "minCursor": 0, "statusCode": 10222}}


class FakeTikHub:
    """Serves scripted following pages keyed by (username, page_id).

    Tests script pages by handle, but the real client walks by `secUid`, so the
    fake resolves ids the same way production does and would break if a caller
    started passing handles to `following_page` again.
    """

    def __init__(
        self,
        pages: dict[str, list[dict[str, Any]]],
        *,
        balance: int = 1000,
        locked: tuple[str, ...] = (),
        unknown: tuple[str, ...] = (),
    ) -> None:
        #: username -> list of page payload dicts, in order
        self._pages = pages
        self._balance = balance
        self._locked = set(locked)
        #: handles TikTok does not resolve at all
        self._unknown = set(unknown)
        self.requests: list[tuple[str, str | None]] = []
        self.profiles: list[str] = []

    async def balance(self) -> int:
        return self._balance

    async def profile(self, username: str) -> Profile:
        self.profiles.append(username)
        if username in self._unknown:
            return Profile(username=username)
        pages = self._pages.get(username) or []
        return Profile(
            username=username,
            sec_uid=sec_uid_for(username),
            followers=5000,
            following=len(pages) * PAGE_SIZE,
            following_locked=username in self._locked,
        )

    async def following_page(
        self, sec_uid: str, page_id: str | None = None, count: int = PAGE_SIZE
    ):
        from ascent.graph.tikhub import parse_following_page

        username = sec_uid.removeprefix("sec-")
        self.requests.append((username, page_id))
        if username in self._locked:
            return parse_following_page(locked_payload())
        pages = self._pages.get(username) or []
        index = 0 if page_id is None else int(page_id.split("-")[-1])
        if index >= len(pages):
            return parse_following_page(following_payload([], None))
        items = pages[index]
        nxt = f"{username}-page-{index + 1}" if index + 1 < len(pages) else None
        return parse_following_page(following_payload(items, nxt))
