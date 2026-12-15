---
name: market-research
description: One brand URL becomes a cited US market brief — shelf position and price band, competitors in three required kinds, three customer segments with reasons to buy and not to buy, US sales-readiness compliance, English angles and real customer quotes.
version: 0.1.0
author: sunchoi
license: MIT
platforms: [linux, macos, windows]
metadata:
  hermes:
    tags: [market-research, us-market, competitors, compliance, positioning]
    category: research
---

# Market Research Skill

Use this when the user wants to understand a brand's **position in the US
market** rather than run a campaign. One URL in, one brief out. The brief is a
document, not a chat message: `market_research_run` produces it, the
`/research` screen renders it, and your reply is a few lines pointing at what
matters.

This is a different job from campaign intake. Kaya (creator-campaign) may
**read** a saved brief with `research_list` / `research_get_section` (살 사람
= `segments`) when proposing a campaign; this skill **builds and writes** the
brief. **Never substitute one for the other** — Kaya must not call
`market_research_run` or the recording tools.

## When to Use

- "미국 시장 분석해줘", "우리 브랜드 미국에서 어디 서?", "경쟁사 정리해줘"
- A bare brand URL with a question about the US, pricing, or competitors.
- "미국에서 이 문구 써도 돼?", "수입 가능해?" — compliance questions about a
  brand you can reach by URL.
- Follow-ups about a brief that already exists ("그 blocker 뭐였지?").

Not this skill: finding creators, writing a campaign brief, outreach. Those are
`creator-campaign`, `creator-sourcing`, and Kaya's board / draft tools.

## Prerequisites

- Plugin `market-research` loaded, so `market_research_run`,
  `market_research_fetch_brand`, `market_research_search`,
  `market_research_get`, `market_research_list` exist.
- A model configured for a live run. Without one, `market_research_run`
  returns `llm_not_configured`; `mode: "mock"` still shows the example brief.

## What the brief covers

| Part | What it answers |
|---|---|
| `headline` | 이 브랜드가 미국에서 어디에 서는지 한 문장 |
| `brand` | 사이트가 말하는 이름·카테고리·가격·클레임·톤·채널 |
| `us_position` | 카테고리 자리, 무엇을 대체하는지, 가격 밴드 + USD, 옆자리, 미국 존재 여부 |
| `presence` | Instagram · TikTok은 TikHub로 측정(팔로워·최근 게시·90일 기준 상태)하고, note는 그 활성이 미국 진출에 무슨 의미인지 분석 문단. Amazon은 페이지. `none`은 계정이 없는 것, `unknown`은 확인이 안 된 것. 새 브리프만 필수 |
| `competitors` | **세 종류 필수** — `k_brand_in_us` · `us_jtbd` · `substitute` |
| `segments` | 서로 다른 고객군 3장 · 장마다 살 이유 / 안 살 이유 |
| `compliance` | product_class · claims(ok/rephrase/banned) · labeling · blockers · Prop 65 · FTC |
| `angles` | 고객군×채널 영문 훅 + 쓰면 안 되는 문구 |
| `voc` | 실제 댓글·후기 인용 + 링크 |
| `sources` / `gaps` | 근거 URL, 그리고 못 찾아서 가설로 남긴 것 |

Analysis is Korean; anything a US customer would read (`first_message_en`,
`hook_en`, `safe_en`) is English. The compliance section is refused by the code
unless it names a `product_class` and sources every blocker, so what you get
back is what survived that gate.

## Procedure

1. **Check for an existing brief first.** Call `market_research_get` with the
   url. A run takes 30–90 seconds and costs tokens; a saved brief answers most
   follow-ups for free. `not_found` → step 2.

2. **Run it.** `market_research_run` with the url. Tell the user it will take
   about a minute *before* you call it, in one line. Do not call
   `market_research_fetch_brand` or `market_research_search` first — `run` does
   both, with the fixed query catalog.

3. **Lead with the conclusion, then the blockers.** Your reply is 3–5 lines:
   - `summary.headline` — where the brand stands.
   - `summary.blockers`, if any. These decide whether the rest matters: a brand
     that cannot be imported does not need messaging advice yet.
   - `summary.banned_claims`, if any — name the phrase and that it has a safe
     English replacement in the brief.
   - Point at the `/research` screen for the rest. Never paste the brief.

4. **Say it is not legal advice, once, when compliance comes up.** The brief
   carries that line itself; repeat it in chat the first time you mention a
   blocker or a banned claim. Do not hedge every sentence.

5. **Follow-ups read the saved brief.** "경쟁사 다시 알려줘", "그 세그먼트 뭐였지?"
   → `market_research_get`, answer from it. Re-run only when the user says the
   site changed or asks for a refresh.

6. **When `problems` comes back.** The brief did not pass validation and was
   not saved. Say which parts are missing in one line (for example "경쟁 유형이
   두 종류만 나와서 저장하지 않았어요") and offer to re-run. Do not fill the
   missing parts yourself.

## Using the step tools

`market_research_fetch_brand` and `market_research_search` exist for narrow
questions where a whole brief is the wrong answer:

- "이 사이트 뭐 파는 거야?" → `market_research_fetch_brand`, answer from `text`.
- "이 문구 미국에서 괜찮아?" on a brand with no brief → `market_research_search`
  with `batch: "compliance"`, then answer from the hits *with links*. Say
  clearly that this is a quick check, not the brief.

Neither tool saves anything. A verdict you reach this way is your reading of a
search result, so cite the URL and do not present it as the brief's conclusion.

## Pitfalls

- **Never invent a number.** No market size, growth rate, share or "N% of
  shoppers" that is not in the brief. The brief's own rule is the same, so if a
  number is not there, it was not found.
- **Never quote a price you were not given.** Prices in the brief are as
  printed; `usd_estimate` is an estimate and must be said as one.
- Do not present `gaps` as findings. They are labelled 미검증 for a reason.
- Do not re-run for a question a saved brief answers. Check first.
- Do not run this on a URL the user has not given you. There is no guessing a
  brand's domain.
- Do not mix this with campaign intake. If the user wants creators, switch to
  `creator-campaign`; the market brief is not a campaign brief and
  `campaign_brief_create` must not be fed from it.
- Do not soften a `banned` claim into a suggestion. "미백" as a US claim makes
  the product a drug — say that plainly and give the `safe_en` replacement.
- Do not offer legal conclusions. The brief names distances and sources; a
  lawyer and a lab confirm them.

## Verification

- `market_research_get` returns the brief after a successful run
  (`saved: true`).
- `summary.competitor_counts` has a non-zero count for all three kinds — that
  is the check that the brief is not just a list of Korean brands.
- `summary.segments` names three different groups.
- `summary.product_class` is set, and every blocker in `summary.blockers` came
  with a source in the brief.
