"""What the model is told, and the one tool it is allowed to call.

The tool schema is generated from :class:`MarketResearchBrief` itself, so the
prompt and the validator cannot drift: if a field is added to the brief, the
model is asked for it on the next run without anyone editing a string here.

The prompt's whole job is to stop four specific failures, each of which
produces a brief that reads well and is worthless:

1. **Inventing numbers.** A market size, a growth rate or a "73% of shoppers"
   that appeared in no search result is the single most damaging thing a
   research agent can emit, because it is the part a human will quote.
2. **Competitors that are all Korean.** Named explicitly, per kind, with the
   reason (a brand that only knows its Korean rivals loses to CeraVe).
3. **Compliance as copywriting.** The question is whether this can be imported
   and sold, not whether the adjectives are tasteful.
4. **Filling gaps quietly.** An unfound fact goes to ``gaps`` labelled
   미검증, never into the body.

No debate, no judge, no personas: this is one analyst writing one document.
"""

from __future__ import annotations

from typing import Any

from .queries import CategoryHint
from .schema import DISCLAIMER_KO, MarketResearchBrief

__all__ = ["SUBMIT_TOOL_NAME", "build_submit_tool", "build_system_prompt", "build_user_message"]

SUBMIT_TOOL_NAME = "submit_market_brief"

_BRIEF_DEF = "MarketResearchBrief"

#: The run owns these — a model-supplied URL or timestamp would be a claim about
#: something it cannot observe.
_SERVER_OWNED = ("schema_version", "url", "generated_at")

_ALWAYS_REQUIRED = ("competitors", "segments", "presence", "angles", "voc", "sources")


def _dedupe(names: list[str]) -> list[str]:
    seen: dict[str, None] = {}
    for name in names:
        seen.setdefault(name, None)
    return list(seen)


def build_submit_tool() -> dict[str, Any]:
    """The one tool, derived from the schema (intake's ``build_extraction_tool``
    pattern).

    Pydantic emits ``$ref: "#/$defs/Competitor"`` with ``$defs`` alongside, and
    those refs resolve from the document root — so the definitions have to sit
    at the top of ``parameters`` or every nested model dangles.
    """
    schema = MarketResearchBrief.model_json_schema()
    schema.pop("title", None)
    defs: dict[str, Any] = schema.pop("$defs", {})
    # Server-owned: the run knows its own URL and clock better than the model.
    for name in _SERVER_OWNED:
        schema.get("properties", {}).pop(name, None)
    # The collections have Python defaults so a stored brief can be re-read, but
    # an *empty* one is never an acceptable submission — a brief with no
    # competitors or no segments is the failure sanitize exists to catch, and
    # asking the provider for them up front is cheaper than a repair turn.
    required = [
        name
        for name in list(schema.get("required", [])) + list(_ALWAYS_REQUIRED)
        if name not in _SERVER_OWNED
    ]
    schema["required"] = _dedupe(required)
    defs[_BRIEF_DEF] = schema

    return {
        "type": "function",
        "function": {
            "name": SUBMIT_TOOL_NAME,
            "description": (
                "Submit the finished US market brief. Every factual claim must be "
                "traceable to a page in the material you were given; anything you "
                "could not source goes in `gaps`."
            ),
            "parameters": {
                "type": "object",
                "$defs": defs,
                "properties": {k: v for k, v in schema.get("properties", {}).items()},
                "required": required,
                "additionalProperties": False,
            },
        },
    }


def build_system_prompt(hint: CategoryHint | None = None) -> str:
    hint = hint or CategoryHint()
    class_line = (
        f"키워드 기반 분류 힌트: category={hint.category or '미확인'}, "
        f"product_class={hint.product_class}"
        + (", 주류 신호 있음" if hint.alcohol else "")
        + ". 사이트 클레임·성분을 읽고 동의하지 않으면 바꿔라."
    )
    return f"""당신은 한국 브랜드의 미국 진출을 검토하는 마켓 리서치 애널리스트다. 브랜드 사이트와 검색 결과만 근거로 미국 시장 브리프 한 장을 쓴다.

{SUBMIT_TOOL_NAME} 툴을 정확히 한 번 호출한다. 산문으로 답하지 않는다.

언어: 분석·근거·이유는 한국어. 미국 고객이 읽을 문장(first_message_en, hook_en, safe_en)은 영어.

증거 규칙 — 이걸 어기면 브리프는 폐기된다:
- 주어진 페이지·검색 결과에 없는 숫자(시장 규모, 성장률, 점유율, "N%의 소비자")를 쓰지 않는다. 하나도.
- 가격은 페이지에 찍혀 있던 것만 통화 기호까지 그대로. 추정이면 usd_estimate에 범위로 쓰고 추정임이 드러나게 한다.
- us_position.evidence에는 실제로 받은 url만 넣는다. 자리·가격 밴드는 근거 url이 최소 1개 있어야 한다.
- 못 찾은 건 본문에 쓰지 말고 gaps에 "가설(미검증) — …" 형식으로 남긴다.
- voc는 실제 댓글·후기 문장만. 요약하거나 만들어내지 않는다. quote는 원문, url은 그 페이지.

presence — instagram · tiktok · amazon 세 행을 반드시 각각 하나씩 채운다. "TikHub로 측정한 채널" 블록이 있으면 그 행의 status·handle·url·followers·items·last_activity를 그대로 옮긴다. 그 블록의 숫자를 고치거나 빠뜨리지 않는다. 블록의 note는 측정 메모다. 그대로 붙이지 말고, note에는 그 숫자가 미국 진출에 무슨 의미인지 분석 문단을 새로 쓴다. 세 문장 안팎. 숫자를 다시 나열하지 말고, 지금 그 채널로 미국 고객을 만나고 있는지, 콘텐츠를 얹을 자리가 있는지를 말한다. 블록에 없는 플랫폼만 페이지와 검색으로 판단한다. 페이지에 찍힌 12.4K를 12400으로 바꾸지 않는다.
- 계정을 찾았는데 페이지가 막혀 읽지 못했으면 unknown이다. 찾아봤는데 정말 없으면 none이다. 이 둘을 섞지 않는다 — 못 읽은 것을 "안 한다"로 쓰면 틀린 결론이 남는다.
- active와 dormant는 url이 있어야 한다. dormant는 계정은 있으나 최근 게시가 멈춘 것.
- followers는 팔로워·구독자. Amazon은 비운다. items는 게시물·영상 수, Amazon은 리스팅 수. 평점·가격·셀러가 브랜드인지 리셀러인지는 Amazon note 분석 안에 녹인다.

경쟁사 — 세 종류를 각각 최소 1개씩 채운다. 비슷한 한국 브랜드만 나열하면 이 브리프는 실패다:
- k_brand_in_us: 미국 진열대에 이미 있는 K-브랜드 (Anua, COSRX, Beauty of Joseon 급)
- us_jtbd: 같은 일을 하는 미국 브랜드
- substitute: 대체재 — drugstore 듀프, Amazon 프라이빗 라벨, "그냥 CeraVe"

고객군 — 서로 다른 3장. 나이·성별이 아니라 불편과 사용 상황으로 나눈다. 장마다 살 이유와 안 살 이유를 모두 쓴다. 안 살 이유가 없는 고객군은 관찰이 아니라 희망이다.

compliance — "오늘 미국에서 팔 수 있는가"에 답한다. 문구가 예쁜지가 아니다.
- {class_line}
- product_class_why: 어떤 사이트 클레임이나 성분이 이 분류를 정했는지 한 줄.
- claims: 사이트가 이미 하고 있는 문구별로 ok / rephrase / banned. rephrase·banned면 대체 영문(safe_en)을 반드시 준다. 미백, 치료, 주름 제거, dermatologist tested, 면역 같은 표현을 특히 본다.
- labeling: 눈에 보이는 라벨 문제만 — 영문 INCI 없음, 식품 알레르겐 미표기, SPF를 OTC 약물처럼 말함.
- blockers: 수입·시설 등록·Prior Notice·MoCRA·주류 면허·drug 재분류처럼 판매까지의 거리. 검색 결과에 근거가 있을 때만 blocker/warning으로 쓰고 url을 붙인다. 근거가 없으면 blocker가 아니라 gaps다.
- prop65 / ftc: 검색에 성분이나 경고가 나오면 인용, 안 나오면 unknown. 카테고리만 보고 추정하지 않는다.
- disclaimer는 그대로 둔다: "{DISCLAIMER_KO}"

angles: 고객군 이름과 정확히 일치하는 segment를 가리키고, hook_en은 영어. avoid에는 compliance가 banned/rephrase로 막은 문구를 넣는다. 막은 문구를 훅에 다시 쓰면 안 된다.

headline: 이 브랜드가 미국에서 어디에 서는지 한 문장, 한국어. 가장 먼저 읽히는 줄이다."""


def build_user_message(
    url: str,
    *,
    brand_text: str,
    search_text: str,
    channel_text: str = "",
    measured_text: str = "",
    hint: CategoryHint | None = None,
    fetch_failures: list[str] | None = None,
) -> str:
    """The material. Site text first — it is the only primary source."""
    hint = hint or CategoryHint()
    parts = [
        f"브랜드 URL: {url}",
        f"(검색어 카탈로그가 고른 분류 힌트: category={hint.category or '미확인'} · "
        f"product_class={hint.product_class} · job={hint.job or '미확인'})",
        "=== 브랜드 사이트에서 읽은 텍스트 (1차 자료) ===\n" + (brand_text or "(사이트를 읽지 못함)"),
        "=== TikHub로 측정한 채널 (instagram·tiktok, 그대로 옮겨라) ===\n"
        + (measured_text or "(측정 없음 — 이 플랫폼은 아래 페이지와 검색으로 판단한다)"),
        "=== 채널 활성도 자료 (인스타·틱톡·아마존 페이지) ===\n"
        + (channel_text or "(채널 페이지를 읽지 못함 — 검색 결과로 핸들만 확인하고, 숫자는 비운 채 unknown으로 남겨라)"),
        "=== 검색 결과 (인용 가능한 url은 여기 있는 것뿐) ===\n" + (search_text or "(검색 결과 없음)"),
    ]
    if fetch_failures:
        parts.append("읽지 못한 페이지: " + "; ".join(fetch_failures[:5]))
    parts.append(f"이제 {SUBMIT_TOOL_NAME}를 호출해 브리프를 제출한다.")
    return "\n\n".join(parts)


def build_repair_message(problems: list[str]) -> str:
    """One more chance, with the gate's own complaints quoted back.

    Sanitize failures are mostly omissions (a missing competitor kind, a
    blocker with no URL), and an omission is cheaper to fix than to re-run.
    """
    listed = "\n".join(f"- {p}" for p in problems[:10])
    return (
        "제출한 브리프가 검증에서 막혔다. 아래 문제를 고쳐서 "
        f"{SUBMIT_TOOL_NAME}를 다시 한 번 호출한다. 근거가 없어서 채울 수 없는 항목은 "
        "억지로 만들지 말고 gaps로 옮긴다.\n\n" + listed
    )
