"""Shared context reads — the facts an agent already has before it asks.

An agent should never ask for something the system can look up. This package
holds the lookups themselves: read-only loaders over the brand, its outreach
mailbox and a campaign snapshot, each returning a :class:`SourceResult` so a
caller can tell "not there" from "could not check".

What it deliberately does not hold: which sources a given agent needs, what to
do when one is missing, or how to phrase the question that follows. Those
differ per agent and live with that agent's own code — this package has no
knowledge of any agent's state machine and imports no plugin.

Caching is by source kind, not by policy here: the database reads are cheap and
always fresh, so they run every turn. When an external API source is added, it
gets a TTL at the composing layer with the scope in its cache key.
"""

from __future__ import annotations

from .loaders import (
    load_brand,
    load_campaign_snapshot,
    load_email_connection,
    load_meta_ads_connection,
    load_store_catalog,
)
from .storefront import store_product_url, storefront_url
from .types import (
    BrandInfo,
    CampaignSnapshot,
    ContextScope,
    EmailConnection,
    MetaAdsConnection,
    SourceResult,
    SourceStatus,
    StoreCatalog,
    StoreProduct,
)

__all__ = [
    "BrandInfo",
    "CampaignSnapshot",
    "ContextScope",
    "EmailConnection",
    "MetaAdsConnection",
    "SourceResult",
    "SourceStatus",
    "StoreCatalog",
    "StoreProduct",
    "load_brand",
    "load_campaign_snapshot",
    "load_email_connection",
    "load_meta_ads_connection",
    "load_store_catalog",
    "store_product_url",
    "storefront_url",
]
