"""Postgres-backed session store.

Replaces hermes-agent's SQLite ``SessionDB`` with the shared Ascent Postgres.
Schema ownership stays in Prisma (`gateway_sessions`, `gateway_messages`); this
module only reads/writes those tables via asyncpg.

- ``session_key`` is stable per chat and unique.
- ``session_id`` is the current logical conversation id; ``/new`` rotates it so
  history reloads clean while the routing row (and any bound campaign) persists.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any

from .config import asyncpg_connect_kwargs
from .session_keys import SessionSource, build_session_key

if TYPE_CHECKING:
    import asyncpg


@dataclass
class SessionRecord:
    session_key: str
    session_id: str
    campaign_id: str | None
    chat_type: str
    chat_id: str
    thread_id: str | None
    user_id: str | None


@dataclass
class TranscriptMessage:
    role: str  # "user" | "assistant" | "system"
    content: str


class SessionStore:
    def __init__(self, database_url: str) -> None:
        self._database_url = database_url
        self._pool: Any | None = None

    async def connect(self) -> None:
        if self._pool is None:
            import asyncpg

            self._pool = await asyncpg.create_pool(
                self._database_url,
                min_size=1,
                max_size=5,
                **asyncpg_connect_kwargs(self._database_url),
            )

    async def close(self) -> None:
        if self._pool is not None:
            await self._pool.close()
            self._pool = None

    @property
    def pool(self) -> Any:
        if self._pool is None:
            raise RuntimeError("SessionStore.connect() must be called before use")
        return self._pool

    async def get_or_create(self, source: SessionSource) -> SessionRecord:
        """Return the existing session for this chat, or create one."""
        session_key = build_session_key(source)
        async with self.pool.acquire() as conn:
            row = await conn.fetchrow(
                """
                SELECT session_key, session_id, campaign_id::text AS campaign_id,
                       chat_type, chat_id, thread_id, user_id
                FROM gateway_sessions
                WHERE session_key = $1
                """,
                session_key,
            )
            if row is not None:
                return _record(row)

            new_id = str(uuid.uuid4())
            session_id = str(uuid.uuid4())
            row = await conn.fetchrow(
                """
                INSERT INTO gateway_sessions
                    (id, session_key, session_id, platform, chat_type, chat_id, thread_id, user_id, status, updated_at)
                VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'active', now())
                ON CONFLICT (session_key) DO UPDATE SET updated_at = now()
                RETURNING session_key, session_id, campaign_id::text AS campaign_id,
                          chat_type, chat_id, thread_id, user_id
                """,
                new_id,
                session_key,
                session_id,
                source.platform,
                source.chat_type,
                source.chat_id,
                source.thread_id,
                source.user_id,
            )
            return _record(row)

    async def load_history(self, session_id: str, limit: int) -> list[TranscriptMessage]:
        """Load the most recent messages for a session, oldest-first."""
        async with self.pool.acquire() as conn:
            rows = await conn.fetch(
                """
                SELECT role, content FROM gateway_messages
                WHERE session_id = $1
                ORDER BY created_at DESC
                LIMIT $2
                """,
                session_id,
                limit,
            )
        rows = list(reversed(rows))
        return [TranscriptMessage(role=r["role"], content=r["content"]) for r in rows]

    async def append_message(
        self, session_id: str, role: str, content: str, slack_message_ts: str | None = None
    ) -> None:
        async with self.pool.acquire() as conn:
            await conn.execute(
                """
                INSERT INTO gateway_messages (id, session_id, role, content, slack_message_ts)
                VALUES ($1, $2, $3, $4, $5)
                """,
                str(uuid.uuid4()),
                session_id,
                role,
                content,
                slack_message_ts,
            )

    async def bind_campaign(self, session_key: str, campaign_id: str) -> bool:
        """Point this chat at a campaign. False when there is no such campaign.

        A chat outlives the campaign it was opened for: a tab left on one that
        was deleted, a kept link, an id from another database. Leaving that to
        the foreign key turned a dead link into a failed turn with a Postgres
        constraint name in the chat bubble, so a missing row is reported to
        the caller instead of raised.
        """
        try:
            uuid.UUID(campaign_id)
        except (AttributeError, TypeError, ValueError):
            return False
        async with self.pool.acquire() as conn:
            result = await conn.execute(
                """
                UPDATE gateway_sessions SET campaign_id = $2::uuid, updated_at = now()
                WHERE session_key = $1
                  AND EXISTS (SELECT 1 FROM campaigns WHERE id = $2::uuid)
                """,
                session_key,
                campaign_id,
            )
        return result.endswith("1")

    async def rotate_session(self, session_key: str) -> str:
        """Start a fresh conversation (`/new`): assign a new session_id.

        The routing row and any bound campaign persist; old messages remain in
        `gateway_messages` under the previous session_id but are no longer
        loaded as history.
        """
        new_session_id = str(uuid.uuid4())
        async with self.pool.acquire() as conn:
            await conn.execute(
                "UPDATE gateway_sessions SET session_id = $2, updated_at = now() WHERE session_key = $1",
                session_key,
                new_session_id,
            )
        return new_session_id

    # -- session_search tool: full-text-ish search over this chat's transcript --

    async def search_messages(
        self, session_key: str, query: str, limit: int = 10
    ) -> list[dict]:
        """Case-insensitive substring search across all messages for a chat.

        Searches every session_id that ever belonged to this session_key (so a
        `/new` doesn't hide older facts), newest first. Backs the `session_search`
        tool without SQLite/FTS5.
        """
        async with self.pool.acquire() as conn:
            rows = await conn.fetch(
                """
                SELECT m.role, m.content, m.created_at
                FROM gateway_messages m
                WHERE m.session_id IN (
                    SELECT session_id FROM gateway_sessions WHERE session_key = $1
                )
                  AND m.content ILIKE '%' || $2 || '%'
                ORDER BY m.created_at DESC
                LIMIT $3
                """,
                session_key,
                query,
                limit,
            )
        return [
            {"role": r["role"], "content": r["content"], "created_at": r["created_at"].isoformat()}
            for r in rows
        ]

    # -- memory / todo tools: per-chat key/value store (gateway_memory) --

    async def memory_set(self, session_key: str, namespace: str, key: str, value: str) -> None:
        async with self.pool.acquire() as conn:
            await conn.execute(
                """
                INSERT INTO gateway_memory (id, session_key, namespace, key, value, updated_at)
                VALUES ($1, $2, $3, $4, $5, now())
                ON CONFLICT (session_key, namespace, key)
                DO UPDATE SET value = EXCLUDED.value, updated_at = now()
                """,
                str(uuid.uuid4()),
                session_key,
                namespace,
                key,
                value,
            )

    async def memory_get(self, session_key: str, namespace: str, key: str) -> str | None:
        async with self.pool.acquire() as conn:
            row = await conn.fetchrow(
                "SELECT value FROM gateway_memory WHERE session_key = $1 AND namespace = $2 AND key = $3",
                session_key,
                namespace,
                key,
            )
        return row["value"] if row else None

    async def memory_list(self, session_key: str, namespace: str) -> list[dict]:
        async with self.pool.acquire() as conn:
            rows = await conn.fetch(
                """
                SELECT key, value, updated_at FROM gateway_memory
                WHERE session_key = $1 AND namespace = $2
                ORDER BY updated_at DESC
                """,
                session_key,
                namespace,
            )
        return [{"key": r["key"], "value": r["value"], "updated_at": r["updated_at"].isoformat()} for r in rows]

    async def memory_delete(self, session_key: str, namespace: str, key: str) -> bool:
        async with self.pool.acquire() as conn:
            result = await conn.execute(
                "DELETE FROM gateway_memory WHERE session_key = $1 AND namespace = $2 AND key = $3",
                session_key,
                namespace,
                key,
            )
        return result.endswith("1")


def _record(row: Any) -> SessionRecord:
    return SessionRecord(
        session_key=row["session_key"],
        session_id=row["session_id"],
        campaign_id=row["campaign_id"],
        chat_type=row["chat_type"],
        chat_id=row["chat_id"],
        thread_id=row["thread_id"],
        user_id=row["user_id"],
    )
