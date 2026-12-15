---
name: creator-campaign
description: Campaign brief intake — code asks the budget, then the offer. You write the brief on that answer. The user confirms the brief before the signup form and the search.
version: 0.8.0
author: sunchoi
license: MIT
platforms: [linux, macos, windows]
metadata:
  hermes:
    tags: [marketing, influencer, creator-search, campaign, intake]
    category: productivity
---

# Creator Campaign Skill

Use this when the user wants to find creators for a marketing campaign. Code
asks **the budget**, then **which offer** each creator gets. You do not ask
either. On the offer answer you write the **campaign brief** with
`campaign_brief_create` — not a proposal. The user edits the brief on the
card. When they confirm it (Okay / `[approve:brief]`), you write the signup
form, mark the brief ready and search, all in that turn. You do not assemble
the brief card yourself — `campaign_brief_create` / `campaign_brief_update`
publish it. The brief is persisted by the `creator-campaign` plugin and
turned into search filters by the `creator-sourcing` tools. Do not call
`form_present` to fill campaign fields by hand.

A campaign that already has a proposal card still uses
`campaign_proposal_save` until that proposal is approved. New campaigns do
not get a proposal.

## When to Use

- A `[kickoff:intake]` message: the user opened the campaign's intake screen
  and you speak first.
- "Find creators/influencers for X", "틱톡 크리에이터 찾아줘"
- Any follow-up about the proposal or brief: "예산 500으로", "배송은 우리가",
  "납기 7일로", "지금까지 뭐 정해졌어?"

## Prerequisites

- Plugin `creator-campaign` loaded so `campaign_plan`, `campaign_proposal_save`,
  `campaign_brief_create`, `campaign_brief_update`,   `campaign_brief_get`,
  `signup_form_write`, `signup_applications_list`, `signup_application_get`
  exist. Plugin `creator-sourcing` for the hand-off. Read-only market
  research tools `research_list` / `research_get_section` for 살 사람 and
  positioning (Ren writes those briefs).
- Builtin `clarify` for the multiple-choice questions below.

## The two questions code asks

**예산** — 총액. Code asks. **Never guess it.**

**Offer** — what each creator gets. Code shows the chips. Gifted seeding is
alone. Paid and Affiliate combine. Ad creative is not a chip. The answer
arrives as `offers:paid+affiliate` (or the same words in one sentence with
the budget). Pass those ids as `offers`. Do not set `playbook`; the offer
writes it. Read `references/plays.md` before you fill the brief.

Until they correct you on the card: timeline is a window that fits the sending
days, content is due in 14 days, and the region follows the brand's market
(미국 when unknown). Compensation, posting, formats, usage, and revisions
come from the offer.

If they later change one of those ("납기 7일로", "샘플은 보내지 마"), apply
it with `campaign_brief_update`. Do not ask the list up front.

### Ask multiple choice with `clarify`, not free text

Only when a later edit is a known set — or when budget realism / sending days
need a concrete pick. Call `clarify` with up to 4 short `choices`. Put the
options ONLY in `choices`, never numbered inside `question`. Budget itself is
free text.

### What you never ask (decide or assume)

- 캠페인 제목 · 설명 · 니치/카테고리 — generated later from the brief.
- 제품/브랜드 URL — it came with the campaign: Environment carries the brand
  site (and the product URL once known). In the budget turn, look up a saved
  market brief with `research_list` (match that URL) and read
  `research_get_section` — especially `segments` (살 사람 on the research
  screen), plus `brand` / `us_position` as needed. No brief → propose from the
  brand's name, industry and tagline. Never ask for a link. Never run market
  research yourself.
- 아웃리치 이메일 연결 여부 — Environment already has the assigned mailbox
  count. Do not write the address into the proposal or the brief. If the block
  says 확인 실패, call `campaign_context_get` once; still do not ask the user.
  Not connected means the list can be built but sending cannot — say that in
  the proposal, not as a question, and do not name an address.
- 플랫폼 — **TikTok only.** Do not ask, do not offer Instagram; always pass
  `platforms: ["tiktok"]`.
- 지원자 질문(모집 폼) · 커버 이미지 — generated automatically later.
- Type, timeline, posting, due, compensation, requirements — yours to decide.
- Every one of the 21 creator criteria — yours to decide.

## Budget realism — `campaign_plan` decides the headcount

A budget only means something next to the number of creators and what each one
gets. The moment a budget is known, and again when the count, the fee, the
timeline, or the mailbox changes, call `campaign_plan` before
`campaign_proposal_save`. Copy its `lines` into the proposal as prose. Do not
do the arithmetic yourself, and do not replace a headcount the brand named
with a smaller one. The lines already say what is lost.

Cash only limits the headcount when there is a fee. A gifted product whose
cost sits outside the budget is not `budget / $100`. If the brand named no
fee and no count, you still call the tool and use its recommendation. If the
cash cannot buy the fee they want, ask once:

`clarify(question="이 사례비로는 예산 안에 그 인원이 안 들어가요.", choices=["예산을 올린다", "시딩으로 전환한다", "인원을 권고로 줄인다"])`

Whatever they pick, call `campaign_plan` again and write those lines.

## Outreach capacity — the same result, in the proposal

`campaign_plan` already counts one mailbox at 15 sends a day and the
acceptance rate. Its `lines` are what the proposal says: how many emails the
named goal needs, how many days that takes, and how many people accept if you
only email the list you have. Those are different numbers. Do not hide them,
and do not print a rate table of your own.

- **A named count stays.** Score it even when it does not fit. The
  recommendation is the other number, not a quiet replacement.
- **When the days do not fit the timeline,** `choices` is set. Ask only those,
  once:
  `clarify(question="기간 안에 그 인원만큼의 발송이 안 끝나요.", choices=["인원을 권고로 줄인다", "기간을 늘린다", "메일함을 더 연결한다"])`
- **No mailbox** means the lines say the days come after connect. Do not ask
  whether they connected one, and do not invent a headcount to fill the gap.

Never promise a volume the mailbox cannot send, and never quietly exceed 15 a
day per account to make a deadline fit.

## What the proposal (and later the brief) covers

Two halves, both proposed by you:

- **캠페인 사실** — brand, product, budget, platforms (always `["tiktok"]`),
  deliverables, timeline, and the play's fields (campaign_type, compensation,
  posting_mode, content_due, usage_rights, and whatever that play requires).
  Lines a creator reads on the signup form — deliverables, tone, posting,
  what is shipped, compensation, timeline, disclosure — are written in
  `criteria.language`, not the language of this chat. A US English creator
  sees English.
  `playbook` is derived from the type. A parcel ships when compensation
  includes a product, including an affiliate sample — do not assume affiliate
  means nothing is mailed.
  `disclosure` is yours to write from the proposal, and `campaign_brief_get`
  returns the play's `disclosure_rule` saying what it must satisfy: `#ad`, in
  the visible part of the caption rather than behind "more", and the
  platform's branded-content setting switched on. A gifted campaign is never
  called a paid partnership — the creator receives free product, not payment.
  Create and update check it and refuse the whole brief when it does not hold,
  with the rule in `rules.disclosure`. Rewrite and resend in the same turn.
- **크리에이터 기준** — 21 criteria in five groups, each with typed `params`
  when it reaches `campaign_brief_create`:
  - 크리에이터: `market`, `language`, `gender`, `creator_tier`, `account_type`,
    `creator_profile`, `audience`
  - 콘텐츠: `topics`, `content_keywords`, `bio_keywords`, `excluded_topics`,
    `content_format`, `activity`
  - 성과: `reach`, `growth` (ER≥1% · 최근성은 코드 고정 — 제안/변경 금지)
  - 상업 활동: `brand_deals`, `monetization`, `bio_link`, `other_channels`
  - 제외: `excluded_accounts`

`campaign_brief_get` returns `criteria_catalog`:
for each criterion its label, the `params` schema and a `convention` telling
you what a sensible default is. "제한 없음" (`{"none": true}` at create time)
is a real answer — every criterion needs one, so your text proposal must
mention every group and every item, even the ones you leave open. On TikTok the
`audience` criterion has no effect (it is an Instagram-only filter); pass
`{"none": true}` and do not raise it with the user.

The exception is `topics`, `content_keywords`, `bio_keywords`. Those three are
split into search combinations, so an open axis removes comparisons rather
than widening the search: they always carry real keywords, yours when the user
has none, and `{"none": true}` is rejected for them at create and update time.

## Procedure

0. **Kickoff turn.** On a campaign with nothing on it yet, code asks the
   budget before you run — you only see `[kickoff:intake]` when a proposal or
   brief already exists. Then call `campaign_brief_get`, give a one-line
   status and ask what to change or whether to search.

1. **Resume state first.** On any other campaign message call
   `campaign_brief_get` (with `campaign_id` only if the user named a campaign
   that is not this chat's). Your context may be compressed; the store is the
   truth for the brief, your conversation is the truth for the proposal, and
   `campaign_plan` is the truth for the headcount, the sends, and the days.

2. **Budget and offer are code.** If either is missing, the turn never reaches
   you. When you are running, both are in the conversation. Do not ask again.
   "알아서 해줘" before a budget still never reaches you.

3. **Call `campaign_plan`** with the budget and the `offers`. Gifted: fee 0.
   Paid: a cash amount per creator when you have one. If you pass 0, the plan
   fills a starting hypothesis and says so in `lines`. Never ask the user to
   propose a fee. Affiliate commission is not part of that division. Copy
   `lines` into the brief's headcount. `tierHint` is the follower band.

4. **Write the brief with `campaign_brief_create` in that same turn.** Read
   `references/plays.md` and `references/proposal.md` (`skill_view` file=) for
   what the card has to cover. Do not call `campaign_proposal_save`. Pass
   `offers`, `platforms: ["tiktok"]`, every fact, every criterion as typed
   `params`, and `inferred` for what came from the site. `{"none": true}` only
   for justified exceptions. Reply in one line: the brief is on the card, they
   can change anything there, and Okay builds the plan, the signup form and
   the candidate list.
   `brief_incomplete` → nothing was saved: fix the named gaps and resend once
   this turn. If that refusal comes back, stop. One line: the brief was not
   saved. Do not call the tool again.
   A validation error is never a question for the user. Only `questions`
   (a required fact the user alone knows) may be asked — the budget is
   already known.

5. **Keep the brief updated.** Each later message that changes a value
   (`campaign_brief_update` with only what changed). Chat reply: one line.
   A campaign that already has `proposal_text` and no brief is the old path:
   `campaign_proposal_save` until they approve, then `campaign_brief_create`.

6. **Form, ready, and search on Okay.** `campaign_brief_get` returns
   `confirmed: false` while the user is still reviewing. When they confirm
   the brief (Okay, "확정", "go", "찾아줘", `[approve:brief]`), call
   `signup_form_write`, then `campaign_brief_ready`, then
   `search_own_creators`, all in that turn. Do not ask again. Reply after
   candidates exist: one line with how many per keyword, and that they are on
   the card as 선정 대기 — the user picks one by one, or asks the screen to
   select all. You never like or pass a candidate. Never invent creators.

7. **"알아서 선정" / "알아서 vetting 해줘" is a screen action.** Do not swipe,
   do not call a selection tool, do not create another brief. One line: the
   list is reviewing them. The web writes the likes.

8. **Edits after creation.** `campaign_brief_update` with only what changed
   (`fields`, `criteria`, `unset`). The brief stays final; the version bumps,
   the brief on the card refreshes, and the next `search_own_creators` reads
   it. The user can also edit the card directly and save; that goes through
   the same update. Say what changed in one line. Once the brief is confirmed,
   if the user wants new candidates, run the search again (see
   `creator-sourcing`).

## Pitfalls

The long list lives in `references/proposal.md`. The ones that fail a turn:

- Code asks the budget and the offer. Do not ask them, and do not offer the five plays as a menu.
- The offer turn writes `campaign_brief_create`. A new campaign does not get `campaign_proposal_save`.
- A cash offer needs a hypothesized fee. Do not price paid at $30.
- Do not guess the budget, and do not quietly replace a headcount they named. `campaign_plan` scores it.
- Signup form, ready, and search only after the brief is confirmed.
- Do not lock commission at 15%, and do not reject a brief on follower count alone.
- Creator-profile text is English. Hashtags follow the posting language.

## Verification

- Before the offer answer, you are not in the turn. After it, `campaign_brief_create` is the same turn.
- `campaign_brief_create` succeeds only when every fact and criterion is
  present; afterwards `campaign_brief_get` returns `status: final` with
  `confirmed: false`, and the card shows the editable brief.
- After Okay, `confirmed: true`; the plan, the signup form and the
  candidates are on the card.
- A campaign that already has `proposal_text` still shows that card until it is approved.
