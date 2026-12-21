"""This agent's context bundle — composed from the shared ``ascent.context`` loaders.

The shared loaders know how to read a brand, a mailbox and a campaign. What
those readings *mean* to a campaign conversation is here: that a connected
mailbox settles the outreach question, that a brand row with nothing in it is
not a brand the model can describe.

The model drives the conversation. This module's job is to make sure it never
asks for something the system already has — not by taking the turn away from
it, but by putting the answers in front of it (``env_block``) and letting it
re-read them on demand (``campaign_context_get``).

Every field keeps the read outcome: ``email_unknown`` is not ``email_connected
= False``. A failed read must never be reported as "no mailbox is connected",
which would have the model offer to set up a mailbox the user already has.
"""

from __future__ import annotations

import asyncio
import logging
from dataclasses import dataclass
from typing import Any, Optional

logger = logging.getLogger("creator_campaign.context")


@dataclass(frozen=True)
class CampaignContextBundle:
    """What the system already knows before the model asks anything."""

    campaign_id: Optional[str] = None
    brand_name: Optional[str] = None
    brand_website: Optional[str] = None
    brand_tagline: Optional[str] = None
    brand_industry: Optional[str] = None
    brand_unknown: bool = False

    email_connected: bool = False
    email: Optional[str] = None
    email_status: Optional[str] = None
    email_unknown: bool = False
    connected_mailbox_count: int = 0

    campaign_name: Optional[str] = None
    brief_status: Optional[str] = None
    brief_intake: Optional[dict] = None
    #: Product facts already known (scraped at campaign creation, or a prior brief).
    product: Optional[str] = None
    product_url: Optional[str] = None

    #: The brand's Kay store, when it has one: slug plus a product page per
    #: item. This is the link to put on a form or in a message — the brief's
    #: `product_url` is wherever the campaign started, often a homepage.
    store_slug: Optional[str] = None
    store_products: tuple[dict[str, Any], ...] = ()

    @property
    def store_product_url(self) -> Optional[str]:
        """The store page for the product this campaign is about.

        Matched on the brief's product URL when it names a handle, because a
        store with ten items should not hand back the first one. Falls back to
        the only product when there is just one.
        """
        linked = [item for item in self.store_products if item.get("url")]
        if not linked:
            return None
        handle = _url_handle(self.product_url)
        if handle:
            for item in linked:
                url = str(item["url"])
                if handle in url:
                    return url
        return str(linked[0]["url"]) if len(linked) == 1 else None

    @property
    def brand_is_known(self) -> bool:
        """A brand row exists *and* says something about the brand.

        A row carrying only a name is what signup leaves behind. Treating it
        as a described brand is how "test" ended up on a brief as the client.
        """
        return bool(self.brand_website or self.brand_tagline or self.brand_industry)

    @property
    def research_url(self) -> Optional[str]:
        """The page the proposal is written from: the product, else the brand site."""
        return self.product_url or self.brand_website or None

    def as_dict(self) -> dict[str, Any]:
        """The whole bundle for ``campaign_context_get``.

        Read outcomes travel with the values: ``brand_unknown`` and
        ``email_unknown`` mean the read failed, which is not the same as the
        thing being absent. No tokens or credentials are here — the loaders
        never select those columns.
        """
        return {
            "campaign": {
                "id": self.campaign_id,
                "name": self.campaign_name,
                "brief_status": self.brief_status or "none",
            },
            "brand": {
                "status": "error" if self.brand_unknown else "ok",
                "name": self.brand_name,
                "website": self.brand_website,
                "tagline": self.brand_tagline,
                "industry": self.brand_industry,
                "described": self.brand_is_known,
            },
            "outreach_email": {
                "status": "error" if self.email_unknown else "ok",
                "connected": None if self.email_unknown else self.email_connected,
                "mailboxes": self.connected_mailbox_count,
                "connection_status": self.email_status,
            },
            "product": {
                "name": self.product,
                "url": self.product_url,
                "store_url": self.store_product_url,
            },
            "store": {
                "slug": self.store_slug,
                "products": [dict(item) for item in self.store_products],
            },
            "research_url": self.research_url,
        }

    def env_block(self) -> str:
        """The ``# Environment`` lines: what is already settled, and how surely.

        Written as facts rather than instructions, with one closing line that
        says what to do with them. The model still runs the conversation; this
        only removes the questions it has no reason to ask.
        """
        lines: list[str] = []

        # Without this line the model reads "no campaign bound" and asks the
        # user for an id the chat already has.
        if self.campaign_id:
            name = f"{self.campaign_name} · " if self.campaign_name else ""
            lines.append(
                f"캠페인: {name}{self.campaign_id} — 이 채팅에 연결됨. "
                "도구는 campaign_id 없이 호출하면 이 캠페인을 쓴다. 캠페인 ID를 묻지 않는다."
            )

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
            # A bare name is a placeholder, not a description. Say so, or the
            # model will write it into the brief as the client.
            lines.append(f"브랜드: 이름만 등록됨 ({self.brand_name}) — 사이트·업종 정보 없음")
        else:
            lines.append("브랜드: 등록된 정보 없음")

        if self.email_unknown:
            lines.append("아웃리치 이메일: 연결 상태 확인 실패 — 연결 여부를 단정하지 말 것")
        elif self.email_connected:
            n = self.connected_mailbox_count
            count = f"배정된 메일함 {n}개. " if n else ""
            lines.append(
                f"아웃리치: 연결됨. {count}"
                "주소는 브리프와 제안서에 적지 않는다. 발송 용량은 배정된 메일함 수다."
            )
        else:
            lines.append("아웃리치: 미연결 — 후보 리스트는 만들 수 있지만 발송은 불가")

        # A product saved on the brief from the brand's own site is how a random
        # page became the campaign. The store catalog replaces it.
        if self.product and not self.store_products:
            product = self.product if not self.product_url else f"{self.product} ({self.product_url})"
            lines.append(f"제품: {product}")
        budget = _known_budget(self.brief_intake)
        if budget:
            lines.append(f"예산: {budget} — 이미 정해져 있다. 다시 묻지 않는다.")

        # The store link is the one a creator can open and buy from. Without
        # this line the model only has the brief's URL, which is usually the
        # brand homepage, and that is what ended up on forms and in drafts.
        if self.store_products:
            listed = " · ".join(
                f"{item['title']} ({item['url']})" if item.get("url") else str(item["title"])
                for item in self.store_products
            )
            lines.append(f"스토어 제품: {listed}")
            lines.append(
                "캠페인에서 홍보하는 제품은 위 스토어 제품이다. 브리프의 product와 "
                "product_url에는 이 목록을 쓴다. 브랜드가 그중 일부를 짚은 경우에만 "
                "그 일부로 좁힌다. 브랜드 사이트에서 상품 페이지를 하나 골라 넣지 않는다. "
                "폼이나 메시지에 제품 링크를 걸 때도 위 스토어 링크를 쓴다. 링크를 지어내지 않는다."
            )
        if self.brand_name:
            lines.append(
                f"해시태그에는 브랜드 이름({self.brand_name})을 넣는다. 카테고리 태그 앞에 둔다."
            )

        brief = {"final": "확정됨", "proposal": "제안 검토 중"}.get(self.brief_status or "", "아직 없음")
        lines.append(f"브리프: {brief}")
        if _shop_agent(self.brief_intake):
            lines.append(
                "캠페인 타입: TikTok Shop agent. 크리에이터 검색·조회·대화 읽기는 "
                "스스로 한다. 콜라보 생성과 메시지 전송은 사람이 크리에이터와 제안"
                "(어필리에이트 수수료 또는 시딩용 무료 샘플)을 말한 뒤에만 한다. "
                "상품 id는 사람이 준다. 숫자 GMV는 어필리에이트 후보, 구간만 있거나 "
                "판매가 없으면 시딩 후보."
            )

        if self.brief_status not in ("final", "proposal"):
            if self.research_url:
                lines.append(
                    f"시장 조사 brief 조회 URL: {self.research_url} — 예산을 받은 턴에 "
                    "`research_list`로 brief를 찾고 `research_get_section`으로 "
                    "segments(살 사람)·brand·us_position 등을 읽은 뒤 같은 턴에 "
                    "제안서를 쓴다. brief가 없으면 브랜드 이름·업종·소개만으로 쓴다. "
                    "링크를 묻지 않는다. 조사 실행·저장은 Ren 일이다."
                )
            elif not self.brand_unknown:
                lines.append(
                    "시장 조사 brief: URL 없음 — 예산을 받으면 브랜드 이름·업종·소개만으로 "
                    "제안서를 쓴다. 링크를 묻지 않는다."
                )

        lines.append(
            "위 값은 시스템이 이미 확인한 것이니 사용자에게 다시 묻지 않는다. "
            "'확인 실패'인 항목만 모르는 상태이며, 최신 값이 필요하면 "
            "`campaign_context_get`으로 다시 읽는다."
        )
        return "\n".join(lines)


def _shop_agent(intake: Optional[dict]) -> bool:
    if not isinstance(intake, dict):
        return False
    fields = intake.get("fields")
    if not isinstance(fields, dict):
        fields = intake
    for key in ("campaignType", "campaigntype"):
        value = fields.get(key)
        if isinstance(value, str) and value.strip() == "tiktok_shop_agent":
            return True
    return False


def _url_handle(url: Optional[str]) -> Optional[str]:
    """The product slug in a URL. A homepage or a listing page has none."""
    if not url:
        return None
    from urllib.parse import urlparse

    parts = [part for part in urlparse(url).path.split("/") if part]
    if len(parts) < 2:
        return None
    slug = parts[-1].lower()
    if slug in ("index", "home", "shop", "products", "collections", "pages"):
        return None
    return slug or None


def _known_budget(intake: Optional[dict]) -> Optional[str]:
    """A budget already stored on the campaign. The chat must not ask for it again."""
    if not isinstance(intake, dict):
        return None
    fields = intake.get("fields") if isinstance(intake.get("fields"), dict) else {}
    raw = fields.get("budget")
    if raw in (None, ""):
        raw = intake.get("budget")
    if raw in (None, ""):
        return None
    return str(raw)


def _product_from_intake(intake: Optional[dict]) -> tuple[Optional[str], Optional[str]]:
    """Product facts a previous pass already confirmed. Never guessed from the brand."""
    if not isinstance(intake, dict):
        return None, None
    fields = intake.get("fields") if isinstance(intake.get("fields"), dict) else {}
    product = fields.get("product") if isinstance(fields.get("product"), str) else None
    if not product and isinstance(intake.get("product"), str):
        product = intake.get("product")
    url = fields.get("product_url") if isinstance(fields.get("product_url"), str) else None
    return (
        product.strip() or None if isinstance(product, str) else None,
        url.strip() or None if isinstance(url, str) else None,
    )


async def load_campaign_context(pool: Any, scope: Any) -> CampaignContextBundle:
    """Read every source this agent uses, keeping partial success.

    One unreadable source leaves its own fields unknown; the others still fill
    in, because a turn that can ask the next question should not stop because
    the mailbox table was slow.
    """
    from ascent.context import (
        load_brand,
        load_campaign_snapshot,
        load_email_connection,
        load_store_catalog,
    )

    brand_res, email_res, campaign_res, store_res = await asyncio.gather(
        load_brand(pool, scope),
        load_email_connection(pool, scope),
        load_campaign_snapshot(pool, scope),
        load_store_catalog(pool, scope),
        return_exceptions=False,
    )

    brand = brand_res.data if brand_res.is_ok else None
    email = email_res.data if email_res.is_ok else None
    campaign = campaign_res.data if campaign_res.is_ok else None
    store = store_res.data if store_res.is_ok else None

    product, product_url = _product_from_intake(campaign.brief_intake if campaign else None)

    return CampaignContextBundle(
        campaign_id=getattr(scope, "campaign_id", None),
        brand_name=brand.name if brand else None,
        brand_website=brand.website if brand else None,
        brand_tagline=brand.tagline if brand else None,
        brand_industry=brand.industry if brand else None,
        brand_unknown=brand_res.is_unknown,
        email_connected=bool(email and email.connected),
        email=email.email if email else None,
        email_status=email.status if email else None,
        email_unknown=email_res.is_unknown,
        connected_mailbox_count=email.mailbox_count if email else 0,
        campaign_name=campaign.name if campaign else None,
        brief_status=campaign.brief_status if campaign else None,
        brief_intake=campaign.brief_intake if campaign else None,
        product=product,
        product_url=product_url,
        store_slug=store.slug if store else None,
        store_products=tuple(
            {"title": item.title, "url": item.url, "price": item.price}
            for item in (store.products if store else ())
        ),
    )


def empty_context() -> CampaignContextBundle:
    """No database reachable: everything unknown, nothing concluded."""
    return CampaignContextBundle(brand_unknown=True, email_unknown=True)
