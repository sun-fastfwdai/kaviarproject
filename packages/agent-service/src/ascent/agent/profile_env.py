"""The ``# Environment`` block — where each profile is standing this turn.

This is the part of a prompt a YAML file cannot hold: it needs the session
store's pool, the brief store, a schema. So ``profile.yaml`` names the builder
(``env: campaign_macro``) and the builder lives here, keyed by that name.

Every builder is best-effort. A missing campaign row, an unreadable brief file
or a store with no pool means the chat starts with less context, not that the
turn fails — so each returns the "nothing bound yet" line instead of raising.
"""

from __future__ import annotations

import inspect
import json
import logging
from typing import Any, Awaitable, Callable

from ..campaign_context import load_campaign_macro
from ..logistics_context import load_brand_logistics
from ..profiles import Profile
from ..session_store import SessionRecord
from .session_env import turn_brand_id

logger = logging.getLogger("ascent.agent.env")

#: ``(profile, session, store) -> env text``. Async because two of the three
#: read from somewhere.
EnvBuilder = Callable[[Profile, SessionRecord, Any], Awaitable[str]]


async def _campaign_macro(_profile: Profile, session: SessionRecord, store: Any) -> str:
    lines = [
        f"Bound campaign id: {session.campaign_id}"
        if session.campaign_id
        else "No campaign is bound to this chat yet."
    ]
    try:
        macro = await load_campaign_macro(store.pool, session.campaign_id)
    except Exception:  # noqa: BLE001 - store not connected / duck-typed store in tests
        macro = None
    if macro:
        try:
            lines += ["", "Current campaign snapshot:", json.dumps(macro, ensure_ascii=False, default=str)]
        except (TypeError, ValueError):
            pass
    return "\n".join(lines)


async def _campaign_context(profile: Profile, session: SessionRecord, store: Any) -> str:
    """What the system already knows about this campaign, so the bot stops asking.

    The brand, the outreach mailbox and the brief state all sit in tables the
    chat never reads, which is how it ends up asking whether a mailbox is
    connected. The plugin that owns the campaign composes those reads into a
    few lines; this builder only asks for them. Without that plugin the chat is
    running on the campaign macro anyway, so that is the fallback.
    """
    block = await _plugin_env_block(session, store)
    if block:
        return block
    return await _campaign_macro(profile, session, store)


async def _plugin_env_block(session: SessionRecord, store: Any) -> str:
    """Ask a loaded plugin for its env lines; "" when none supplies them.

    Duck-typed on purpose: the core must not import a plugin, and a plugin that
    changes its internals must not be able to break prompt assembly.
    """
    try:
        from ..plugins.loader import loaded_plugins

        for plugin in loaded_plugins():
            builder = getattr(plugin.module, "env_block", None)
            if builder is None:
                continue
            block = builder(getattr(store, "pool", None), session.campaign_id)
            if inspect.isawaitable(block):
                block = await block
            if block:
                return str(block)
    except Exception:  # noqa: BLE001 - a missing env line is context, not a failed turn
        logger.exception("[context] env block failed for campaign %s", session.campaign_id)
    return ""


def _signed_in_brand() -> str:
    brand = turn_brand_id()
    if not brand:
        return ""
    return (
        f" The signed-in brand id is `{brand}`. Pass it as `brandId` on "
        "`open_store_draft` so only this brand's shop is replaced."
    )


async def _store_slug(_profile: Profile, session: SessionRecord, _store: Any) -> str:
    brand = _signed_in_brand()
    if session.thread_id:
        return (
            f"This chat is about the store `{session.thread_id}`. Use that slug for reads and edits. "
            "\"rebuild\" re-runs the build on this shop: `get_store` gives `sourceUrl`, "
            "then `open_store_draft` → `scrape_catalog` → `price_products` → `publish_store`. "
            "No new campaign."
            + brand
        )
    return "No store yet in this chat. A brand URL is what starts one." + brand


async def _research_brief(_profile: Profile, session: SessionRecord, _store: Any) -> str:
    """Which brief this chat is about. Plugin tools hold the draft/brief itself."""
    brief_id = (session.thread_id or "").strip()
    if not brief_id:
        return (
            "No brief in this chat yet. A brand URL is what starts one: open a "
            "draft with `research_draft_open` and work the sequence to "
            "`research_commit`."
        )
    return (
        f"This chat is about brief `{brief_id}`. "
        "Use `research_get_section` / `research_list` to read it; if a draft "
        "is open, keep filling it rather than starting over."
    )


async def _marketing_kit(_profile: Profile, session: SessionRecord, _store: Any) -> str:
    """Which brief this kit markets. Plugin tools hold the kit itself."""
    brief_id = (session.thread_id or "").strip()
    if not brief_id:
        return (
            "No brief is bound to this chat yet. A kit cannot exist without a "
            "committed research brief — check research_list; if the brand has "
            "one, open the kit with `marketing_kit_open`; if not, say the "
            "research has to happen first."
        )
    return (
        f"This chat markets brief `{brief_id}`. "
        "Use `marketing_kit_get` to read the kit, or `marketing_kit_open` if "
        "none exists yet."
    )


async def _logistics_brand(_profile: Profile, session: SessionRecord, store: Any) -> str:
    """Which brand this logistics chat is about — its stores and open campaigns.

    The agent needs to know which store slugs and campaign ids it can read
    before it calls anything, so the list is in the prompt rather than behind a
    tool call. A brand id threads the chat (``thread_role: brand``); the runner
    does not bind it, so it lives on ``thread_id``.
    """
    brand_id = (session.thread_id or "").strip()
    if not brand_id:
        return (
            "No brand is bound to this chat yet. Once one is, this block lists "
            "its store slugs and open campaigns — the slug feeds order reads, "
            "the campaign id feeds shipment reads."
        )

    snapshot = None
    try:
        snapshot = await load_brand_logistics(getattr(store, "pool", None), brand_id)
    except Exception:  # noqa: BLE001 - store not connected / duck-typed store in tests
        snapshot = None

    lines = [f"This chat handles logistics for brand `{brand_id}`."]
    if snapshot:
        try:
            lines += [
                "",
                "Brand snapshot (stores by slug, open campaigns by id):",
                json.dumps(snapshot, ensure_ascii=False, default=str),
                "",
                "Use a store `slug` for order reads and settings; a `campaignId` "
                "for shipment reads. Never guess one that is not listed.",
            ]
        except (TypeError, ValueError):
            pass
    return "\n".join(lines)


async def _ads_brand(_profile: Profile, session: SessionRecord, store: Any) -> str:
    """Which brand's paid ads this chat is about, and whether it can act.

    Asked of the ``ads`` plugin by key rather than by duck-typing, because
    ``_plugin_env_block`` above takes the first plugin that has an ``env_block``
    and hands it a campaign id — an ads block has neither that argument nor
    that meaning. A brand id threads the chat (``thread_role: brand``), so the
    runner does not bind it and it lives on ``thread_id``.
    """
    brand_id = (session.thread_id or "").strip()
    if not brand_id:
        return (
            "No brand is bound to this chat yet. Once one is, this block says "
            "whether Meta is connected and which ad account is selected."
        )

    block = await _named_plugin_env(
        "ads", "ads_env_block", getattr(store, "pool", None), brand_id
    )
    if block:
        return block
    return f"This chat is about brand `{brand_id}`'s paid ads."


async def _named_plugin_env(key: str, attr: str, pool: Any, arg: Any) -> str:
    """Ask one named plugin for its env lines; "" when it is not loaded.

    Duck-typed like ``_plugin_env_block``, but addressed: the core must not
    import a plugin, and a bot's own block must not be answerable by whichever
    other plugin happened to load first.
    """
    try:
        from ..plugins.loader import loaded_plugins

        for plugin in loaded_plugins():
            if plugin.key != key:
                continue
            builder = getattr(plugin.module, attr, None)
            if builder is None:
                return ""
            block = builder(pool, arg)
            if inspect.isawaitable(block):
                block = await block
            return str(block or "")
    except Exception:  # noqa: BLE001 - a missing env line is context, not a failed turn
        logger.exception("[context] %s env block failed for %s", key, arg)
    return ""


async def _none(_profile: Profile, _session: SessionRecord, _store: Any) -> str:
    return ""


ENV_BUILDERS: dict[str, EnvBuilder] = {
    "campaign_macro": _campaign_macro,
    "campaign_context": _campaign_context,
    "store_slug": _store_slug,
    "research_brief": _research_brief,
    "marketing_kit": _marketing_kit,
    "logistics_brand": _logistics_brand,
    "ads_brand": _ads_brand,
    "none": _none,
}


async def build_env(profile: Profile, session: SessionRecord, store: Any) -> str:
    """The environment block for this profile's turn."""
    builder = ENV_BUILDERS.get(profile.env)
    if builder is None:
        # parse_profile validates env against ENV_KINDS, so this means a kind
        # was added to the model without a builder.
        logger.warning("profile %s: no env builder for %r", profile.name, profile.env)
        return ""
    return await builder(profile, session, store)
