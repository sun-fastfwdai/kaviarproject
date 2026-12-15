"""Marketing kit — one committed brief becomes missions: propose → ok → execute → review.

The library is the agent's working memory. :class:`~ascent.marketing.schema.MarketingKit`
holds the selling points and every mission with its state; the ``marketing``
plugin's tools are thin wrappers that load the kit, apply one judgment, check
it (relational rules + the compliance screen), and save. There is no one-call
pipeline on purpose — the proposal/approval split is the product.
"""

from .produce import (
    ProduceError,
    ProducedAsset,
    build_still_prompt,
    default_assets_dir,
    marketing_mode,
    produce_still,
    produce_video,
    video_mode,
)
from .schema import (
    ALLOWED_TRANSITIONS,
    CHANNELS,
    KIT_SCHEMA_VERSION,
    MISSION_KINDS,
    MISSION_STATUSES,
    PUBLISH_CHANNELS,
    RETAILER_KINDS,
    AssetMission,
    CreatorCandidate,
    CreatorMission,
    Goal,
    MarketingKit,
    Mission,
    PublishRecord,
    RetailerCandidate,
    RetailerMission,
    SellingPoint,
)
from .screen import Screen, screen_from_brief
from .store import FileKitStore, KitPointerStore, default_kit_store, default_pointer_store

__all__ = [
    "ALLOWED_TRANSITIONS",
    "CHANNELS",
    "KIT_SCHEMA_VERSION",
    "MISSION_KINDS",
    "MISSION_STATUSES",
    "PUBLISH_CHANNELS",
    "RETAILER_KINDS",
    "AssetMission",
    "CreatorCandidate",
    "CreatorMission",
    "FileKitStore",
    "Goal",
    "KitPointerStore",
    "MarketingKit",
    "Mission",
    "ProduceError",
    "ProducedAsset",
    "PublishRecord",
    "RetailerCandidate",
    "RetailerMission",
    "Screen",
    "SellingPoint",
    "build_still_prompt",
    "default_assets_dir",
    "default_kit_store",
    "default_pointer_store",
    "marketing_mode",
    "produce_still",
    "produce_video",
    "screen_from_brief",
    "video_mode",
]
