"""CLI for the creator graph.

    python -m ascent.graph --max-requests 200
    python -m ascent.graph import tmp/sonia_raee_following.json

Needs ``DATABASE_URL`` and ``TIKHUB_API_KEY`` in the environment
(``set -a; source .env.local; set +a``). Ctrl-C asks the crawl to stop after
the page in flight, which is safe: every finished page is already committed.

Seeds are picked by score (``--picker score``, the default) with no LLM. The
older LLM picker is ``--picker llm`` or ``GRAPH_PICKER=llm``; it uses its own
small model (``DEFAULT_MODEL``) rather than ``AGENT_LLM_MODEL`` — pass
``--model`` or set ``GRAPH_LLM_MODEL`` to change it.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import logging
import os
import signal
import sys
from dataclasses import replace
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from ..agent.conversation import Interruptible
from ..agent.llm import make_llm
from ..config import Config, crawl_database_url
from .agent import DEFAULT_GOAL, run_graph_agent
from .classify import classify
from .retag import retag
from .scheduler import run_graph_scheduler
from .store import AccountRow, PgGraphStore
from .tikhub import RawAccount, TikHubClient, TikHubError

REPORT_ROOT = Path(__file__).resolve().parents[3] / "tmp" / "tiktok-graph-runs"

#: The crawl runs on a small model on purpose, so it ignores ``AGENT_LLM_MODEL``
#: rather than inheriting whatever the chat CM is set to. Picking a seed is
#: reading a ranked list and applying the rules in INSTRUCTIONS.md — no reasoning
#: the cheap tier cannot do. What it is not is small: a session is four LLM turns
#: over a prompt that grows with every page walked, which on the flagship costs
#: several times the TikHub requests it is spending. Override per run with
#: ``--model``, or for a deployment with ``GRAPH_LLM_MODEL``. Must be a model
#: the OpenAI project has enabled: ours has no gpt-5.4 nano/mini, and a missing
#: one fails every session with 403 model_not_found.
DEFAULT_MODEL = "gpt-4o-mini"


def _log(line: str) -> None:
    print(line, flush=True)


def _tikhub_key() -> str:
    key = (os.environ.get("TIKHUB_API_KEY") or "").strip()
    if not key:
        raise SystemExit("TIKHUB_API_KEY is not set")
    return key


PICKERS = ("score", "llm")


def _picker(override: str | None = None) -> str:
    picker = (override or os.environ.get("GRAPH_PICKER") or "score").strip().lower()
    if picker not in PICKERS:
        raise SystemExit(f"GRAPH_PICKER must be one of {', '.join(PICKERS)} (got {picker!r})")
    return picker


def _graph_model(override: str | None) -> str:
    return (override or os.environ.get("GRAPH_LLM_MODEL") or DEFAULT_MODEL).strip()


def _graph_provider(model: str) -> str:
    """Pick the API from the crawl model, not from the chat CM's provider.

    ``.env.local`` sets ``AGENT_LLM_PROVIDER=anthropic`` for Kay/Kaya. The crawl
    default is a cheap GPT. If we inherit the chat provider, ``make_llm`` sends
    ``gpt-4o-mini`` to Anthropic and the session dies before the first seed.
    Unknown names fail here rather than being sent to the chat provider.
    """
    name = model.strip().lower()
    if name.startswith(("gpt-", "o1", "o3", "o4", "chatgpt")):
        return "openai"
    if name.startswith("claude"):
        return "anthropic"
    raise SystemExit(
        f"Don't know which API serves {model!r}. "
        "Pass a gpt-* or claude* model, or set GRAPH_LLM_MODEL."
    )


def _load_dotenv() -> None:
    """Fill missing env vars from the nearest repo ``.env.local``. Does not override."""
    path: Path | None = None
    for parent in Path(__file__).resolve().parents:
        candidate = parent / ".env.local"
        if candidate.is_file():
            path = candidate
            break
    if path is None:
        return
    for line in path.read_text(encoding="utf-8").splitlines():
        text = line.strip()
        if not text or text.startswith("#") or "=" not in text:
            continue
        key, value = text.split("=", 1)
        key = key.strip()
        if key and key not in os.environ:
            os.environ[key] = value.strip().strip('"').strip("'")


def _graph_config(model_override: str | None) -> Config:
    model = _graph_model(model_override)
    config = Config.from_env()
    return replace(
        config,
        llm_model=model,
        llm_provider=_graph_provider(model),
    )


def _write_report(payload: dict[str, Any]) -> Path:
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    out_dir = REPORT_ROOT / stamp
    out_dir.mkdir(parents=True, exist_ok=True)
    path = out_dir / "run.json"
    path.write_text(json.dumps(payload, indent=2, ensure_ascii=False), encoding="utf-8")
    return path


async def _status() -> int:
    """Show DB counts and TikHub remaining requests. No crawl, no LLM."""
    config = Config.from_env()
    store = PgGraphStore(crawl_database_url())
    await store.connect()
    try:
        counts = await store.counts()
    finally:
        await store.close()
    _log(
        f"accounts total={counts['total']} ugc={counts['ugc']} beauty={counts['beauty']} "
        f"email={counts['with_email']} us={counts['us']}"
    )
    by_metro = counts.get("by_metro") or {}
    if by_metro:
        metros = "  ".join(f"{name}={n}" for name, n in by_metro.items())
        _log(f"metros {metros}")
    _log(
        f"seeds expanded={counts['seeds_expanded']} locked={counts['seeds_locked']} "
        f"in_progress={counts['seeds_in_progress']}"
    )
    key = (os.environ.get("TIKHUB_API_KEY") or "").strip()
    if not key:
        _log("tikhub TIKHUB_API_KEY is not set")
        return 0
    try:
        quota = await TikHubClient(key).balance()
    except Exception as exc:  # noqa: BLE001 — status should still print DB counts
        _log(f"tikhub unreachable: {exc}")
    else:
        _log(f"tikhub quota={quota} requests")
    return 0


async def _crawl(args: argparse.Namespace) -> int:
    config = _graph_config(args.model)
    logging.basicConfig(level=getattr(logging, config.log_level, logging.INFO), format="%(message)s")
    # OpenAI/httpx DEBUG dumps full chat payloads into the crawl log and dwarfs
    # the useful [page]/[seed] lines — and the I/O alone slows short-seed runs.
    for name in ("openai", "openai._base_client", "httpx", "httpcore"):
        logging.getLogger(name).setLevel(logging.WARNING)
    store = PgGraphStore(crawl_database_url())
    await store.connect()
    client = TikHubClient(_tikhub_key())
    interrupt = Interruptible()
    picker = _picker(args.picker)
    llm = make_llm(config) if picker == "llm" else None
    _log(f"picker {picker}" + (f"  model {llm.provider_info}" if llm else ""))

    loop = asyncio.get_running_loop()
    for sig in (signal.SIGINT, signal.SIGTERM):
        try:
            loop.add_signal_handler(sig, interrupt.interrupt)
        except NotImplementedError:  # pragma: no cover - Windows
            pass

    try:
        if llm is None:
            result = await run_graph_scheduler(
                store=store,
                client=client,
                max_requests=args.max_requests,
                goal=args.goal,
                on_log=_log,
                interrupt=interrupt,
            )
        else:
            result = await run_graph_agent(
                llm=llm,
                store=store,
                client=client,
                max_requests=args.max_requests,
                goal=args.goal,
                on_log=_log,
                interrupt=interrupt,
                max_iterations=args.max_iterations,
            )
    except TikHubError as exc:
        raise SystemExit(
            "TikHub refused the key. Update TIKHUB_API_KEY in .env.local "
            f"and re-run. ({exc})"
        ) from exc
    finally:
        await store.close()

    path = _write_report(result)
    _log(f"report {path}")
    return 0


async def _import(args: argparse.Namespace) -> int:
    """Load a following dump collected before this module existed.

    One-time bulk load, not an API for feeding seeds: the dump becomes ordinary
    accounts plus one expanded seed, and every later seed comes from the DB.
    """
    config = Config.from_env()
    payload = json.loads(Path(args.path).read_text(encoding="utf-8"))
    seed = (args.seed or payload.get("seed") or "").strip().lstrip("@").lower()
    if not seed:
        raise SystemExit("dump has no `seed` field; pass --seed")

    rows: list[AccountRow] = []
    for item in payload.get("rows") or []:
        username = str(item.get("username") or "").strip().lstrip("@").lower()
        if not username:
            continue
        raw = RawAccount(
            username=username,
            name=str(item.get("name") or ""),
            bio=str(item.get("bio") or ""),
            followers=int(item.get("followers") or 0),
            following=int(item["following"]) if item.get("following") is not None else None,
            hearts=int(item.get("hearts") or 0),
            videos=int(item.get("videos") or 0),
            verified=bool(item.get("verified")),
            private=bool(item.get("private")),
        )
        tags = classify(raw.name, raw.bio)
        # The dump carried an email column; keep it when the bio no longer parses.
        tags.email = tags.email or (str(item.get("email") or "").strip() or None)
        rows.append(AccountRow(raw=raw, tags=tags))

    store = PgGraphStore(crawl_database_url())
    await store.connect()
    try:
        stats = await store.import_accounts(seed, rows)
        counts = await store.counts()
    finally:
        await store.close()
    _log(f"imported {stats['seen']} rows from @{seed} ({stats['new']} new)")
    _log(
        f"accounts total={counts['total']} ugc={counts['ugc']} beauty={counts['beauty']} "
        f"email={counts['with_email']} us={counts['us']}"
    )
    return 0


async def _enrich_biolink(args: argparse.Namespace) -> int:
    """Pull cities off link-in-bio pages for accounts the bio regex left blank.

    Free of TikHub cost: URLs come from the signature text we already stored.
    Linktree/Beacons often 403 a plain HTTP client; those are counted as
    ``blocked`` and left for a browser scrape later. Personal sites still open.
    """
    from .biolink import enrich_bio_link, extract_bio_link

    config = Config.from_env()
    store = PgGraphStore(crawl_database_url())
    await store.connect()
    filled = blocked = errors = no_loc = 0
    try:
        async with store.pool.acquire() as conn:
            rows = await conn.fetch(
                """
                SELECT username, name, bio, bio_link
                FROM tiktok_accounts
                WHERE coalesce(metro, '') = ''
                  AND (
                    coalesce(bio_link, '') <> ''
                    OR bio ~* '(https?://|www\\.|linktr\\.ee/|beacons\\.ai/|stan\\.store/)'
                  )
                ORDER BY (email IS NOT NULL) DESC,
                         (is_ugc OR is_beauty) DESC,
                         followers DESC
                LIMIT $1
                """,
                args.limit,
            )
            # Backfill bio_link from the bio text first so the column is useful
            # even when the page itself will not open.
            for r in rows:
                if r["bio_link"]:
                    continue
                url = extract_bio_link(r["bio"] or "")
                if url:
                    await conn.execute(
                        """
                        UPDATE tiktok_accounts
                        SET bio_link = $2, updated_at = now()
                        WHERE username = $1 AND bio_link IS NULL
                        """,
                        r["username"],
                        url,
                    )

        _log(f"enrich-biolink candidates={len(rows)} limit={args.limit}")
        for r in rows:
            result = await enrich_bio_link(bio=r["bio"] or "", explicit_link=r["bio_link"])
            if result.url and not r["bio_link"]:
                async with store.pool.acquire() as conn:
                    await conn.execute(
                        """
                        UPDATE tiktok_accounts
                        SET bio_link = coalesce(bio_link, $2), updated_at = now()
                        WHERE username = $1
                        """,
                        r["username"],
                        result.url,
                    )
            if result.status == "fetched" and result.metro:
                await store.apply_location(
                    r["username"],
                    city=result.city,
                    metro=result.metro,
                    bio_link=result.url,
                )
                filled += 1
                _log(f"[hit   ] @{r['username']}  {result.metro}/{result.city}  {result.url}")
            elif result.status == "blocked":
                blocked += 1
            elif result.status == "error":
                errors += 1
            else:
                no_loc += 1
    finally:
        await store.close()

    _log(
        f"[done  ] filled={filled}  blocked={blocked}  no_location={no_loc}  "
        f"error={errors}  candidates={len(rows)}"
    )
    return 0


async def _enrich_location_once(
    *,
    store: PgGraphStore,
    llm: Any,
    limit: int,
    batch_size: int,
) -> tuple[int, int, int]:
    """Process up to ``limit`` pending bios. Returns (filled, no_signal, fetched)."""
    from .location_llm import extract_locations

    rows = await store.pending_bio_enrich(limit=limit)
    if not rows:
        return 0, 0, 0

    filled = skipped = 0
    batch_size = max(1, batch_size)
    for i in range(0, len(rows), batch_size):
        chunk = rows[i : i + batch_size]
        guesses = await extract_locations(rows=chunk, llm=llm)
        by = {g.username: g for g in guesses}
        attempted: list[str] = []
        for r in chunk:
            username = r["username"]
            attempted.append(username)
            guess = by.get(username)
            if guess is None or (not guess.metro and not guess.topics):
                skipped += 1
                continue
            await store.apply_bio_enrichment(
                username,
                city=guess.city,
                metro=guess.metro,
                topics=guess.topics or None,
            )
            if guess.metro:
                filled += 1
                _log(
                    f"[hit   ] @{username}  {guess.metro}"
                    f"{'/' + guess.city if guess.city else ''}"
                    f"{'  ' + guess.country if guess.country else ''}"
                    f"{'  topics=' + ','.join(guess.topics) if guess.topics else ''}"
                )
            else:
                skipped += 1
        # Misses still get a stamp so the loop does not re-pay for them.
        await store.mark_bio_enrich_attempted(attempted)
    return filled, skipped, len(rows)


async def _enrich_location(args: argparse.Namespace) -> int:
    """Fill unknown locations with a cheap LLM read of name + bio.

    With ``--loop``, keep catching up until interrupted — run beside the crawl,
    not inside it.
    """
    config = _graph_config(args.model)
    logging.basicConfig(level=getattr(logging, config.log_level, logging.INFO), format="%(message)s")
    for name in ("openai", "openai._base_client", "httpx", "httpcore"):
        logging.getLogger(name).setLevel(logging.WARNING)
    llm = make_llm(config)
    store = PgGraphStore(crawl_database_url())
    await store.connect()
    interrupt = Interruptible()

    def _on_signal(signum: int, _frame: Any) -> None:
        interrupt.interrupt()
        _log(f"[signal] {signum} — finishing current batch")

    signal.signal(signal.SIGINT, _on_signal)
    signal.signal(signal.SIGTERM, _on_signal)

    total_filled = total_skip = total_seen = 0
    try:
        _log(f"model {llm.provider_info}")
        round_n = 0
        while True:
            round_n += 1
            if interrupt.requested:
                break
            filled, skipped, fetched = await _enrich_location_once(
                store=store,
                llm=llm,
                limit=args.limit,
                batch_size=args.batch_size,
            )
            total_filled += filled
            total_skip += skipped
            total_seen += fetched
            _log(
                f"[round  ] {round_n}  fetched={fetched}  filled={filled}  "
                f"no_signal={skipped}  session_filled={total_filled}"
            )
            if not getattr(args, "loop", False):
                break
            if fetched == 0:
                sleep_s = int(getattr(args, "sleep", 30))
                _log(f"[idle  ] no pending bios — sleep {sleep_s}s")
                for _ in range(sleep_s):
                    if interrupt.requested:
                        break
                    await asyncio.sleep(1)
                continue
            await asyncio.sleep(0.5)
    finally:
        await store.close()

    _log(
        f"[done  ] filled={total_filled}  no_signal={total_skip}  "
        f"seen={total_seen}  loop={bool(getattr(args, 'loop', False))}"
    )
    return 0


async def _retag() -> int:
    """Reclassify stored accounts and backfill page target counts. No crawl."""
    config = Config.from_env()
    store = PgGraphStore(crawl_database_url())
    await store.connect()
    try:
        counts = await retag(store, log=_log)
    finally:
        await store.close()
    _log(f"[done  ] accounts={counts['accounts']}  pages={counts['pages']}")
    return 0


def main(argv: list[str] | None = None) -> int:
    _load_dotenv()
    parser = argparse.ArgumentParser(prog="ascent.graph", description="Grow the TikTok creator DB")
    sub = parser.add_subparsers(dest="command")
    sub.add_parser("status", help="Print DB counts and TikHub quota; do not crawl")

    parser.add_argument("--max-requests", type=int, default=100, help="TikHub requests this session")
    parser.add_argument("--goal", default=None, help=f"Overrides INSTRUCTIONS.md (default: {DEFAULT_GOAL})")
    parser.add_argument(
        "--picker",
        choices=PICKERS,
        default=None,
        help="How seeds are chosen (default: GRAPH_PICKER or score)",
    )
    parser.add_argument("--max-iterations", type=int, default=12, help="LLM calls per kick (llm picker)")
    parser.add_argument(
        "--model",
        default=None,
        help=f"LLM for the llm picker (default: GRAPH_LLM_MODEL or {DEFAULT_MODEL})",
    )

    imp = sub.add_parser("import", help="One-time load of a following dump")
    imp.add_argument("path")
    imp.add_argument("--seed", default=None)

    enrich = sub.add_parser(
        "enrich-biolink",
        help="Fill unknown locations from link-in-bio pages (no TikHub cost)",
    )
    enrich.add_argument("--limit", type=int, default=500, help="Max accounts to try this run")

    loc = sub.add_parser(
        "enrich-location",
        help="Fill unknown locations with a cheap LLM read of name+bio (separate from crawl)",
    )
    loc.add_argument("--limit", type=int, default=200, help="Max accounts per round")
    loc.add_argument("--batch-size", type=int, default=40, help="Bios per LLM call")
    loc.add_argument(
        "--loop",
        action="store_true",
        help="Keep catching up until Ctrl-C (run beside the crawl)",
    )
    loc.add_argument(
        "--sleep",
        type=int,
        default=30,
        help="Seconds to wait when the pending queue is empty (loop mode)",
    )

    sub.add_parser(
        "retag",
        help="Backfill is_beauty_business and per-page target counts over stored data",
    )

    args = parser.parse_args(argv)
    if args.command == "status":
        return asyncio.run(_status())
    if args.command == "import":
        return asyncio.run(_import(args))
    if args.command == "enrich-biolink":
        return asyncio.run(_enrich_biolink(args))
    if args.command == "enrich-location":
        return asyncio.run(_enrich_location(args))
    if args.command == "retag":
        return asyncio.run(_retag())
    return asyncio.run(_crawl(args))


if __name__ == "__main__":
    sys.exit(main())
