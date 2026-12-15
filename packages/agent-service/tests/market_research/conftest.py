"""A brief that passes the gate, so each test can break exactly one thing.

The fixtures are builders rather than constants: every check in ``sanitize``
says "this brief is missing X", and the only honest way to test that is to take
a brief that passes and remove X.
"""

from __future__ import annotations

import os
import sys
from typing import Any

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "..", "src"))

SITE = "https://melixir.com"


def good_brief() -> dict[str, Any]:
    """Three competitor kinds, three distinct segments, everything sourced."""
    return {
        "headline": "비건 진정 라인으로 미국 masstige 자리를 노릴 수 있다.",
        "url": SITE,
        "brand": {
            "name": "Melixir",
            "category": "비건 스킨케어",
            "hero_products": ["Vegan Rescue Cream"],
            "site_prices": ["₩28,000"],
            "site_claims": ["병풀 70% 함유", "잡티를 옅게 하는 미백 기능성"],
            "tone": "조용하고 정직한 톤",
            "existing_channels": ["Instagram"],
            "pages": [SITE, f"{SITE}/products/rescue-cream"],
        },
        "us_position": {
            "category_slot": "진정 크림 · 비건 인증을 앞세운 masstige",
            "replaces": "Cicaplast를 쓰던 사람의 두 번째 크림",
            "price_band": "masstige",
            "usd_estimate": "$28",
            "neighbor_line": "Glow Recipe와 Beauty of Joseon 사이",
            "us_presence": [],
            "evidence": ["https://www.sephora.com/brand/glow-recipe"],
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
                "note": "팔로워 4만 명대에 최근에도 올라오고 있다. 미국 진출 전에 이미 영어로 말할 자리가 있다.",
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
                "note": "계정은 있으나 2024년 11월 이후 게시가 없다. 지금 틱톡으로 미국 고객을 만나고 있지 않다.",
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
                "note": "공식 스토어는 없고 리셀러 리스팅만 있다. 브랜드가 가격과 설명을 통제하지 못한다.",
                "evidence": ["https://www.amazon.com/s?k=melixir"],
            },
        ],
        "competitors": [
            {
                "kind": "k_brand_in_us",
                "name": "Beauty of Joseon",
                "price": "$17",
                "message": "쌀·인삼 전통 성분",
                "channels": ["Amazon"],
                "weakness": "비건 인증 없음",
                "url": "https://beautyofjoseon.com",
            },
            {
                "kind": "us_jtbd",
                "name": "Glow Recipe",
                "price": "$35",
                "message": "과일 성분 진정",
                "channels": ["Sephora"],
                "weakness": "향이 강함",
                "url": "https://www.glowrecipe.com",
            },
            {
                "kind": "substitute",
                "name": "CeraVe Moisturizing Cream",
                "price": "$16",
                "message": "피부과 추천 기본템",
                "channels": ["Target"],
                "weakness": "브랜드 이야기가 없음",
                "url": "https://www.cerave.com",
            },
        ],
        "segments": [
            {
                "name": "가을마다 볼이 붉어지는 사람",
                "situation": "찬바람에 볼이 붉어져 크림을 돌려 쓴다",
                "reasons_to_buy": ["병풀 70%가 성분표 맨 앞"],
                "reasons_not_to_buy": ["$28은 두 번째 크림으로 비싸다"],
                "first_message_en": "70% centella for the cheek that goes red every fall.",
                "primary_channel": "Instagram",
                "success_metric": "저장 대비 장바구니",
            },
            {
                "name": "동물성 원료를 피하는 사람",
                "situation": "전성분을 검색해 동물성 원료가 없는지 확인한다",
                "reasons_to_buy": ["비건 인증이 라벨에 있다"],
                "reasons_not_to_buy": ["미국 인증 기관이 아니라 신뢰가 덜하다"],
                "first_message_en": "Certified vegan, and the full INCI is on the page.",
                "primary_channel": "검색",
                "success_metric": "PDP 체류",
            },
            {
                "name": "K-뷰티를 처음 사보는 사람",
                "situation": "틱톡에서 보고 한 개만 시험 삼아 산다",
                "reasons_to_buy": ["단품 가격이 부담스럽지 않다"],
                "reasons_not_to_buy": ["배송이 오래 걸릴 것 같다"],
                "first_message_en": "Start with one. Ships from the US in two days.",
                "primary_channel": "TikTok",
                "success_metric": "첫 구매 전환",
            },
        ],
        "compliance": {
            "product_class": "cosmetic",
            "product_class_why": "진정·보습 표현만 있고 OTC 성분이 없어 화장품으로 본다",
            "claims": [
                {
                    "site_phrase": "잡티를 옅게 하는 미백 기능성",
                    "verdict": "banned",
                    "safe_en": "helps even out the look of dark spots",
                    "why": "미백은 미국에서 약물 주장이 된다",
                },
                {
                    "site_phrase": "병풀 70% 함유",
                    "verdict": "ok",
                    "safe_en": "70% centella asiatica extract",
                    "why": "함량 표기는 사실 진술",
                },
            ],
            "labeling": [
                {
                    "issue": "영문 INCI 전성분이 없다",
                    "severity": "warning",
                    "why": "미국 판매 라벨에는 INCI가 필요하다",
                    "url": "https://www.fda.gov/cosmetics/cosmetics-labeling",
                }
            ],
            "blockers": [
                {
                    "topic": "MoCRA 시설 등록",
                    "severity": "blocker",
                    "detail": "시설 등록과 제품 리스팅 없이 미국 판매가 막힌다",
                    "url": "https://www.fda.gov/cosmetics/mocra",
                }
            ],
            "prop65": {
                "status": "unknown",
                "note": "관련 성분이 검색에 나오지 않았다",
                "ingredients": [],
                "url": "",
            },
            "ftc": {
                "status": "flag",
                "note": "피부과 테스트 완료 표현의 시험 자료가 사이트에 없다",
                "url": "https://www.ftc.gov/business-guidance/advertising-marketing",
            },
            "disclaimer": "법률 자문이 아니다.",
        },
        "angles": [
            {
                "segment": "가을마다 볼이 붉어지는 사람",
                "channel": "Instagram",
                "hook_en": "70% centella. Nothing from an animal.",
                "avoid": ["whitening"],
            }
        ],
        "voc": [
            {
                "quote": "향이 없어서 좋았어요.",
                "url": "https://www.oliveyoung.co.kr/review/1",
                "market": "kr",
                "about": "brand",
            }
        ],
        "sources": [
            {"url": "https://www.fda.gov/cosmetics/mocra", "note": "MoCRA 등록 의무"}
        ],
        "gaps": ["미국 소비자 가격 수용도 — 가설(미검증)"],
    }


@pytest.fixture
def brief_dict() -> dict[str, Any]:
    return good_brief()
