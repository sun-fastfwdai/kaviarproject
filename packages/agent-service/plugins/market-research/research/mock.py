"""One hand-written brief, used when ``MARKET_RESEARCH_MODE=mock``.

A live run costs a site fetch, three search batches and an LLM turn, and takes
a minute. Neither the ``/research`` screen nor a contract test needs any of
that, so both can ask for this instead and get a brief that passes the same
gate — the fixture is built through :class:`MarketResearchBrief`, so a schema
change breaks it immediately rather than silently leaving the screen rendering
a shape nothing produces any more.

It is a K-beauty brand because that is the case the brief was designed around:
already-imported Korean competitors, a US brand doing the same job, a drugstore
substitute, and a cosmetic/drug claim problem sitting in the site's own copy.
The URLs are real pages; the analysis is illustrative.
"""

from __future__ import annotations

from .schema import MarketResearchBrief

__all__ = ["MOCK_BRAND_URL", "mock_brief"]

MOCK_BRAND_URL = "https://www.melixir.com"

_MOCK: dict = {
    "url": MOCK_BRAND_URL,
    "generated_at": "2026-09-14T00:00:00+00:00",
    "headline": "비건 인증 + 병풀 진정으로 미국 masstige 스킨케어 자리를 노릴 수 있다. 다만 '미백' 문구는 미국에서 약물 주장이 된다.",
    "brand": {
        "name": "Melixir",
        "category": "비건 스킨케어 (진정·립케어)",
        "hero_products": ["Vegan Rescue Cream", "Vegan Lip Butter", "Calming Toner"],
        "site_prices": ["₩28,000", "₩18,000", "₩32,000"],
        "site_claims": [
            "비건 인증 · 동물성 원료 무첨가",
            "병풀 추출물 70%로 피부 진정",
            "피부과 테스트 완료 (dermatologist tested)",
            "잡티를 옅게 하는 미백 기능성",
        ],
        "tone": "조용하고 정직한 톤. 성분 함량을 앞에 쓰고 과장을 피한다.",
        "existing_channels": ["Instagram", "네이버 스마트스토어", "올리브영"],
        "pages": [
            "https://www.melixir.com",
            "https://www.melixir.com/products/vegan-rescue-cream",
            "https://www.melixir.com/pages/about",
        ],
    },
    "us_position": {
        "category_slot": "성분 함량을 앞세운 비건 진정 스킨케어. Sephora의 clean beauty 선반과 Amazon K-beauty 사이.",
        "replaces": "First Aid Beauty나 Krave를 쓰던 민감성 피부 소비자의 진정 크림 한 칸.",
        "price_band": "masstige",
        "usd_estimate": "$24–32",
        "neighbor_line": "이 가격대 옆자리는 Beauty of Joseon($18)과 Krave Beauty($28)다. $32를 넘기면 Glow Recipe와 붙는다.",
        "us_presence": ["Amazon 일부 리셀러만", "공식 미국 스토어 없음"],
        "evidence": [
            "https://www.amazon.com/s?k=melixir",
            "https://www.sephora.com/shop/clean-skin-care",
        ],
    },
    "presence": [
        {
            "platform": "instagram",
            "status": "active",
            "handle": "@melixir_official",
            "url": "https://www.instagram.com/melixir_official/",
            "followers": "48.2K",
            "items": "312",
            "last_activity": "3일 전",
            "note": "팔로워 4만 명대에 최근 3일 안에도 올라오고 있다. 미국 진출 전에 이미 영어로 말할 자리가 있고, 릴스가 주 2회라 새 제품을 얹을 주기가 있다. 다만 이 팔로워가 미국 구매자인지는 숫자만으로 알 수 없다.",
            "evidence": ["https://www.instagram.com/melixir_official/"],
        },
        {
            "platform": "tiktok",
            "status": "dormant",
            "handle": "@melixir",
            "url": "https://www.tiktok.com/@melixir",
            "followers": "1,204",
            "items": "6",
            "last_activity": "2024-11",
            "note": "계정은 있으나 2024년 11월 이후 게시가 없다. 지금 틱톡으로 미국 고객을 만나고 있지 않다. 진출 영상을 이 계정에 이어서 올리면 멈춘 계정의 첫 영상이 되므로, 새로 키울지 먼저 정해야 한다.",
            "evidence": ["https://www.tiktok.com/@melixir"],
        },
        {
            "platform": "amazon",
            "status": "active",
            "handle": "Melixir",
            "url": "https://www.amazon.com/s?k=melixir",
            "followers": "",
            "items": "4",
            "last_activity": "",
            "note": "공식 스토어는 없고 리셀러 리스팅 4개가 평점 4.3으로 팔리고 있다. 미국 소비자는 이미 검색에서 이 이름을 보지만, 브랜드가 가격과 설명을 통제하지 못한다. 공식 입점 전에 리셀러 리스팅이 첫인상이 된다.",
            "evidence": ["https://www.amazon.com/s?k=melixir"],
        },
    ],
    "competitors": [
        {
            "kind": "k_brand_in_us",
            "name": "Beauty of Joseon",
            "price": "$18",
            "message": "쌀과 한방 성분, 검증된 선크림 하나로 들어왔다.",
            "channels": ["Amazon", "TikTok Shop", "Ulta"],
            "weakness": "비건·클린 인증 서사가 없다. 민감성 소비자에게 줄 근거가 성분 이름뿐이다.",
            "url": "https://beautyofjoseon.com",
        },
        {
            "kind": "k_brand_in_us",
            "name": "Anua",
            "price": "$22",
            "message": "어성초 77% — 숫자로 말하는 진정.",
            "channels": ["Amazon", "TikTok Shop"],
            "weakness": "제품 수가 빠르게 늘어 브랜드 톤이 흐려졌다.",
            "url": "https://anua.com",
        },
        {
            "kind": "us_jtbd",
            "name": "Krave Beauty",
            "price": "$28",
            "message": "피부를 쉬게 하라 (skin barrier reset).",
            "channels": ["DTC", "Sephora"],
            "weakness": "비건 인증이 아니라 창업자 서사에 기댄다. 성분 함량을 공개하지 않는다.",
            "url": "https://kravebeauty.com",
        },
        {
            "kind": "us_jtbd",
            "name": "First Aid Beauty",
            "price": "$34",
            "message": "민감성 피부를 위한 약국 같은 안심.",
            "channels": ["Sephora", "Amazon"],
            "weakness": "가격이 높고 clean/vegan 포지션이 약하다.",
            "url": "https://www.firstaidbeauty.com",
        },
        {
            "kind": "substitute",
            "name": "CeraVe Moisturizing Cream",
            "price": "$16",
            "message": "피부과가 추천하는 세라마이드, 그냥 이거 쓰면 된다.",
            "channels": ["Target", "Amazon", "CVS"],
            "weakness": "감각적 경험이 없다. 향·텍스처·브랜드에 애착이 생기지 않는다.",
            "url": "https://www.cerave.com/skincare/moisturizers/moisturizing-cream",
        },
        {
            "kind": "substitute",
            "name": "Amazon Basic Care / PL 진정 크림",
            "price": "$9–12",
            "message": "같은 성분, 절반 가격.",
            "channels": ["Amazon"],
            "weakness": "리뷰 신뢰도가 낮고 재구매 이유를 만들지 못한다.",
            "url": "https://www.amazon.com/s?k=centella+cream",
        },
    ],
    "segments": [
        {
            "name": "성분을 읽는 민감성 피부",
            "situation": "레티놀·산 제품을 쓰다 피부가 뒤집혀서, 진정 단계 하나를 다시 고르는 중이다.",
            "reasons_to_buy": [
                "병풀 70%처럼 함량이 숫자로 적혀 있어 비교가 된다",
                "비건 인증이 '자극 없음'의 대리 신호로 읽힌다",
            ],
            "reasons_not_to_buy": [
                "미국에 공식 판매처가 없어 정품·유통기한을 믿기 어렵다",
                "CeraVe가 $16인데 $28을 낼 이유를 아직 못 찾는다",
            ],
            "first_message_en": "70% centella, nothing else doing the work. For skin you just over-exfoliated.",
            "primary_channel": "Reddit r/AsianBeauty · TikTok 성분 리뷰",
            "success_metric": "성분 리뷰 영상 1개당 저장 수와 상세페이지 체류 시간",
        },
        {
            "name": "비건을 기준으로 사는 사람",
            "situation": "화장품도 식품처럼 인증을 확인하고 사는 습관이 있고, 쓰던 브랜드가 인수되면 갈아탄다.",
            "reasons_to_buy": [
                "비건 인증이 마케팅 문구가 아니라 인증 기관으로 확인된다",
                "립 제품까지 같은 기준으로 맞출 수 있다",
            ],
            "reasons_not_to_buy": [
                "cruelty-free 인증(Leaping Bunny) 표기가 미국 기준으로 보이지 않는다",
                "포장의 재활용 가능 여부가 사이트에 없다",
            ],
            "first_message_en": "Certified vegan, lip to face. Same standard you already read labels for.",
            "primary_channel": "Instagram · 비건 커뮤니티 뉴스레터",
            "success_metric": "인증 배지 클릭률과 세트 구매 비중",
        },
        {
            "name": "K-뷰티 입문자",
            "situation": "TikTok에서 본 한국 제품을 처음 사보려는데, 이름을 아는 브랜드가 두세 개뿐이다.",
            "reasons_to_buy": [
                "가격이 Amazon K-beauty 평균 대에서 크게 벗어나지 않는다",
                "루틴 설명이 단계별로 짧게 적혀 있다",
            ],
            "reasons_not_to_buy": [
                "브랜드 이름을 들어본 적이 없다",
                "Anua·Beauty of Joseon이 이미 리뷰 수로 안심을 준다",
            ],
            "first_message_en": "Start with the calming step. One product, 70% centella, no guessing.",
            "primary_channel": "TikTok Shop · Amazon",
            "success_metric": "첫 구매 전환율과 리뷰 30개 도달 속도",
        },
    ],
    "compliance": {
        "product_class": "cosmetic",
        "product_class_why": "세안·보습·진정 목적의 국소 제품이고 약물 효능을 내세우지 않는다. 다만 '미백 기능성' 문구 하나가 drug 주장으로 재분류될 소지가 있다.",
        "claims": [
            {
                "site_phrase": "잡티를 옅게 하는 미백 기능성",
                "verdict": "banned",
                "safe_en": "Helps skin look brighter and more even.",
                "why": "미국에서 'whitening'과 색소 변화를 약속하는 표현은 피부 구조·기능을 바꾼다는 주장이어서 화장품이 아니라 OTC 약물로 분류된다. 한국 기능성 화장품 표기를 그대로 번역하면 안 된다.",
            },
            {
                "site_phrase": "피부과 테스트 완료 (dermatologist tested)",
                "verdict": "rephrase",
                "safe_en": "Tested under dermatological supervision on 32 subjects (2024 panel).",
                "why": "FTC는 'dermatologist tested'를 쓰려면 누가 무엇을 얼마나 테스트했는지 입증할 수 있어야 한다고 본다. 시험 조건을 붙이면 유지할 수 있다.",
            },
            {
                "site_phrase": "병풀 추출물 70%로 피부 진정",
                "verdict": "ok",
                "safe_en": "70% centella asiatica extract to calm visible redness.",
                "why": "함량 표기와 '진정(calming)'은 외관에 대한 화장품 주장이라 그대로 쓸 수 있다.",
            },
        ],
        "labeling": [
            {
                "issue": "영문 INCI 전성분 표기가 사이트와 패키지에 없다",
                "severity": "blocker",
                "why": "미국 판매 화장품은 성분을 INCI 명으로 내림차순 표기해야 한다. 한글 성분명만으로는 진열이 불가하다.",
                "url": "https://www.fda.gov/cosmetics/cosmetics-labeling/cosmetics-labeling-guide",
            },
            {
                "issue": "용량 표기가 mL 단독 — fl oz 병기 없음",
                "severity": "warning",
                "why": "FPLA는 내용량을 미국 관용 단위와 미터법으로 함께 적도록 요구한다.",
                "url": "https://www.fda.gov/cosmetics/cosmetics-labeling/cosmetics-labeling-guide",
            },
        ],
        "blockers": [
            {
                "topic": "MoCRA 시설 등록 · 제품 리스팅",
                "severity": "blocker",
                "detail": "미국에 판매하려면 제조 시설을 FDA에 등록하고 제품을 리스팅해야 한다. 한국 OEM 공장 이름·FEI 번호를 먼저 확보해야 진행된다.",
                "url": "https://www.fda.gov/cosmetics/cosmetics-laws-regulations/modernization-cosmetics-regulation-act-2022-mocra",
            },
            {
                "topic": "'미백' 표기로 인한 drug 재분류",
                "severity": "warning",
                "detail": "현재 문구를 그대로 영문화하면 OTC 약물로 취급될 수 있다. 문구를 바꾸면 해소되는 문제이므로 라벨·상세페이지를 먼저 정리한다.",
                "url": "https://www.fda.gov/cosmetics/cosmetics-laws-regulations/it-cosmetic-drug-or-both-or-it-soap",
            },
        ],
        "prop65": {
            "status": "unknown",
            "note": "검색 결과에서 이 브랜드 성분에 대한 Prop 65 경고 사례를 찾지 못했다. 전성분표를 받은 뒤 확인이 필요하다.",
            "ingredients": [],
            "url": "",
        },
        "ftc": {
            "status": "flag",
            "note": "'피부과 테스트 완료'와 후기 인용을 함께 쓰고 있어, 시험 자료와 후기 수집 조건(대가성 여부)을 보관해야 한다.",
            "url": "https://www.ftc.gov/business-guidance/resources/health-products-compliance-guidance",
        },
    },
    "angles": [
        {
            "segment": "성분을 읽는 민감성 피부",
            "channel": "Reddit · TikTok 성분 리뷰",
            "hook_en": "70% centella. One job: calm the skin you just wrecked.",
            "avoid": ["잡티를 옅게 하는 미백 기능성"],
        },
        {
            "segment": "비건을 기준으로 사는 사람",
            "channel": "Instagram",
            "hook_en": "Certified vegan, lip to face — same standard, every product.",
            "avoid": ["피부과 테스트 완료 (dermatologist tested)"],
        },
        {
            "segment": "K-뷰티 입문자",
            "channel": "TikTok Shop",
            "hook_en": "Your first Korean step, and the only one you need.",
            "avoid": ["잡티를 옅게 하는 미백 기능성"],
        },
    ],
    "voc": [
        {
            "quote": "I stopped using actives for two weeks and just used a centella cream. My face finally calmed down.",
            "url": "https://www.reddit.com/r/AsianBeauty/comments/centella-reset",
            "market": "us",
            "about": "category",
        },
        {
            "quote": "성분 보고 샀는데 향이 없어서 좋아요. 자극 하나도 없었어요.",
            "url": "https://www.oliveyoung.co.kr/store/goods/getGoodsDetail.do",
            "market": "kr",
            "about": "brand",
        },
        {
            "quote": "Honestly CeraVe does the same thing for half the price, unless you care about the vegan part.",
            "url": "https://www.reddit.com/r/SkincareAddiction/comments/cerave-vs-kbeauty",
            "market": "us",
            "about": "competitor",
        },
    ],
    "sources": [
        {"url": "https://www.melixir.com", "note": "브랜드 사이트 — 가격·클레임·톤"},
        {
            "url": "https://www.fda.gov/cosmetics/cosmetics-laws-regulations/it-cosmetic-drug-or-both-or-it-soap",
            "note": "화장품 vs 약물 구분 기준",
        },
        {
            "url": "https://www.fda.gov/cosmetics/cosmetics-laws-regulations/modernization-cosmetics-regulation-act-2022-mocra",
            "note": "MoCRA 시설 등록·제품 리스팅",
        },
        {"url": "https://www.amazon.com/s?k=melixir", "note": "미국 판매 현황 — 리셀러만"},
        {
            "url": "https://www.reddit.com/r/AsianBeauty/comments/centella-reset",
            "note": "진정 단계에 대한 미국 소비자 언어",
        },
    ],
    "gaps": [
        "가설(미검증) — 미국 소비자가 '비건'을 '저자극'으로 읽는다고 보고 있으나, 이 브랜드 카테고리에서 확인한 조사 결과는 찾지 못했다.",
        "가설(미검증) — 목표 소매 가격 $28은 옆자리 브랜드 가격에서 역산한 것이고, 관세·물류비를 넣은 원가 계산은 하지 않았다.",
        "전성분(INCI) 원본을 확보하지 못해 Prop 65 해당 성분 여부를 판단하지 못했다.",
    ],
}


def mock_brief(url: str | None = None) -> MarketResearchBrief:
    """The fixture, validated through the schema. ``url`` overrides the brand URL."""
    data = dict(_MOCK)
    if url:
        data["url"] = url
    return MarketResearchBrief.model_validate(data)
