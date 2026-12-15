"""What the ads chat already knows before it asks — the brand and its ad account.

The shared loaders read a brand and a Meta connection. What those readings
*mean* to an ads conversation is here: that a grant without a chosen ad account
cannot spend, that a failed read is not a disconnected account.

Every field keeps the read outcome. ``meta_unknown`` is not ``meta_connected =
False``: reporting an unreachable table as "Meta is not connected" would have
the chat walk someone through an OAuth flow they already completed.
"""

from __future__ import annotations

import asyncio
import logging
from dataclasses import dataclass
from typing import Any, Optional

logger = logging.getLogger("ads.context")


@dataclass(frozen=True)
class AdsContextBundle:
    """What the system already knows before the model asks anything."""

    brand_id: Optional[str] = None
    brand_name: Optional[str] = None
    brand_website: Optional[str] = None
    brand_tagline: Optional[str] = None
    brand_industry: Optional[str] = None
    brand_unknown: bool = False

    #: An OAuth grant exists and is not revoked.
    meta_connected: bool = False
    #: Connected *and* an ad account is chosen — the only state that can spend.
    meta_ready: bool = False
    meta_status: Optional[str] = None
    ad_account_id: Optional[str] = None
    ad_account_name: Optional[str] = None
    currency: Optional[str] = None
    meta_user_name: Optional[str] = None
    page_name: Optional[str] = None
    page_names: tuple[str, ...] = ()
    meta_unknown: bool = False

    @property
    def brand_is_known(self) -> bool:
        """A brand row exists *and* says something about the brand.

        A row carrying only a name is what signup leaves behind; it is not a
        brand the chat can describe back to anyone.
        """
        return bool(self.brand_website or self.brand_tagline or self.brand_industry)

    def as_dict(self) -> dict[str, Any]:
        """The whole bundle for ``ads_context_get``.

        Read outcomes travel with the values, and no credentials are here —
        the loaders never select the token column.
        """
        return {
            "brand": {
                "status": "error" if self.brand_unknown else "ok",
                "id": self.brand_id,
                "name": self.brand_name,
                "website": self.brand_website,
                "tagline": self.brand_tagline,
                "industry": self.brand_industry,
                "described": self.brand_is_known,
            },
            "meta_ads": {
                "status": "error" if self.meta_unknown else "ok",
                "connected": None if self.meta_unknown else self.meta_connected,
                "ready": None if self.meta_unknown else self.meta_ready,
                "connection_status": self.meta_status,
                "ad_account_id": self.ad_account_id,
                "ad_account_name": self.ad_account_name,
                "currency": self.currency,
                "meta_user_name": self.meta_user_name,
                "page_name": self.page_name,
                "page_names": list(self.page_names),
            },
        }

    def env_block(self) -> str:
        """The ``# Environment`` lines: what is settled, and how surely.

        Facts, with one closing line saying what to do with them. The model
        still runs the conversation; this only removes the questions it has no
        reason to ask.
        """
        lines: list[str] = []

        if self.brand_unknown:
            lines.append("브랜드: 조회 실패 — 아직 알 수 없음")
        elif self.brand_is_known:
            parts = [self.brand_name or "이름 없음"]
            if self.brand_website:
                parts.append(self.brand_website)
            if self.brand_industry:
                parts.append(self.brand_industry)
            lines.append("브랜드: " + " · ".join(parts))
            if self.brand_tagline:
                lines.append(f"브랜드 소개: {self.brand_tagline}")
        elif self.brand_name:
            lines.append(f"브랜드: 이름만 등록됨 ({self.brand_name}) — 사이트·업종 정보 없음")
        else:
            lines.append("브랜드: 등록된 정보 없음")

        if self.meta_unknown:
            lines.append("Meta 광고: 연결 상태 확인 실패 — 연결 여부를 단정하지 말 것")
        elif self.meta_ready:
            account = self.ad_account_name or self.ad_account_id or "이름 없음"
            detail = f"{account} ({self.currency})" if self.currency else account
            lines.append(f"Meta 광고: 연결됨 · 광고 계정 선택됨 — {detail}")
            if self.page_names:
                chosen = (
                    f" · 고른 페이지 {self.page_name}"
                    if self.page_name
                    else " · 아직 고른 페이지 없음"
                )
                lines.append("Facebook 페이지: " + ", ".join(self.page_names) + chosen)
        elif self.meta_connected:
            lines.append(
                "Meta 광고: 연결됨 · 광고 계정 미선택 — 계정을 고르기 전에는 조회도 집행도 불가"
            )
        elif self.meta_status:
            # A row that exists but is revoked/erroring: reconnect, not set up.
            lines.append(f"Meta 광고: 연결 끊김 ({self.meta_status}) — 다시 연결해야 함")
        else:
            lines.append("Meta 광고: 미연결 — 설정에서 연결해야 광고를 읽을 수 있음")

        lines.append(
            "위 값은 시스템이 이미 확인한 것이니 사용자에게 다시 묻지 않는다. "
            "'확인 실패'인 항목만 모르는 상태이며, 방금 연결했다고 하면 "
            "`ads_context_get`으로 다시 읽는다."
        )
        return "\n".join(lines)


async def load_ads_context(pool: Any, brand_id: Optional[str]) -> AdsContextBundle:
    """Read every source this agent uses, keeping partial success.

    One unreadable source leaves its own fields unknown; the other still fills
    in, because a turn that can answer half the question should not stop
    because one table was slow.
    """
    from ascent.context import ContextScope, load_brand, load_meta_ads_connection

    scope = ContextScope(brand_id=brand_id)
    brand_res, meta_res = await asyncio.gather(
        load_brand(pool, scope),
        load_meta_ads_connection(pool, scope),
        return_exceptions=False,
    )

    brand = brand_res.data if brand_res.is_ok else None
    meta = meta_res.data if meta_res.is_ok else None

    return AdsContextBundle(
        brand_id=brand_id,
        brand_name=brand.name if brand else None,
        brand_website=brand.website if brand else None,
        brand_tagline=brand.tagline if brand else None,
        brand_industry=brand.industry if brand else None,
        brand_unknown=brand_res.is_unknown,
        meta_connected=bool(meta and meta.connected),
        meta_ready=bool(meta and meta.ready),
        meta_status=meta.status if meta else None,
        ad_account_id=meta.ad_account_id if meta else None,
        ad_account_name=meta.ad_account_name if meta else None,
        currency=meta.currency if meta else None,
        meta_user_name=meta.meta_user_name if meta else None,
        page_name=meta.page_name if meta else None,
        page_names=meta.page_names if meta else (),
        meta_unknown=meta_res.is_unknown,
    )


def empty_context() -> AdsContextBundle:
    """No database reachable: everything unknown, nothing concluded."""
    return AdsContextBundle(brand_unknown=True, meta_unknown=True)
