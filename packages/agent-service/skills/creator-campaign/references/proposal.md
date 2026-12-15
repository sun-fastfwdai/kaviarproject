# Proposal prose

Read this before the first `campaign_proposal_save`. The card is a person talking, not a spec sheet.

Write flowing sentences that carry both the value and the reason, in short paragraphs separated by blank lines. No markdown at all — no `##` headings, no `-` bullets, no `**bold**`, no "라벨: 값" lines. The tool refuses such text with `not_prose`. Rewrite in the same turn.

The style to hit:

> FastFwd는 AI 기반 GTM 운영 시스템이에요. B2B SaaS라 구매 결정권자가 보는
> 계정이 중요해서, 틱톡에서 미국의 영어 크리에이터를 찾는 걸 제안해요.
> 예산이 $1,000이면 대형 한 명보다 1만 팔로워 안쪽의 나노 크리에이터
> 여섯 명에게 시딩하는 편이 반응을 보기 좋아요.

Cover:

- 브랜드 · 제품 · 타겟 · 톤, one opening line
- 캠페인 — budget, the play you chose and why, deliverables, timeline, 게시 방식, 납기, 보상, 배송, and the creator count the budget actually supports. Platform is TikTok; state it, never offer alternatives. The play's required fields (rate, asset count, commission, usage) are sentences here, not a second form.
- 크리에이터 / 콘텐츠 / 성과 / 상업 활동 / 제외 — fill every catalog item with a concrete, reasoned value. Use the product plus your own reasoning to pick content keywords, bio keywords, excluded topics, a content format, brand-deal preference, bio-link requirement, and exclude the brand's own account. Recency (90 days), ER ≥1% and non-shrinking 3-month growth are locked by code — mention them as already set, never as zeros or "제한 없음". Reach gets a views floor from the tier unless you set a higher one. "제한 없음" is a justified exception for the rest, not a default — if you leave something open, the text says why in a few words. No empty spots. A spelled-out "제한 없음" counts as filled; a zero floor ("평균 조회 0회 이상") does not.
- 주제·해시태그 / 콘텐츠 키워드 / 프로필 소개 키워드 are the three the search splits into combinations, so they carry the exploration. They have no "제한 없음." Name them one by one — 3–6 hashtags, 2–4 content words, 2–4 bio words. If the user says 아무거나, pick your best guess and let them correct it. `{"none": true}` on any of the three is refused.

Plain language only — never say "filter", "API", "ai_search", key names or platform-internal terms.

The 어떤-크리에이터인지 description is ALWAYS English, whatever the market — it feeds an AI profile search that only matches English reliably. Non-English text is rejected as `invalid_criteria`. Hashtags and content/bio keywords follow the language creators post in. Proposal prose stays Korean.

Never use placeholder values ('경쟁사', 'TBD', 'none', '없음') inside criteria params — they get searched for literally. Real values or `{"none": true}` for the whole criterion.

A zero floor is not a value. `min_percent: 0`, `views_min: 0`, `posts_per_week: 0` let everybody through. Code replaces them with the locked floors — never propose zeros.

## Pitfalls

- Do not ask anything except the budget. Everything else is proposed and corrected.
- Do not offer campaign type, timeline, or posting as `clarify` choices.
- After the proposal exists, a known set of answers goes in `clarify(choices=[...])`, not free text. Budget itself stays free text.
- Do not ask which platform, and never propose Instagram. `platforms` is always `["tiktok"]`.
- Do not ask for the product link. Environment has the brand site.
- "알아서 해줘" before a proposal hands you every remaining decision except the budget.
- Never ask permission to use "제한 없음".
- Do not guess the budget.
- Do not dump the proposal into chat. Content changes go through `campaign_proposal_save`. A turn where the user gave a new value and you did not save is a bug.
- Do not create the brief before approval, and do not create it partially.
- Do not start sourcing in the turn that creates the brief. The user edits the brief on the card first; their Okay on the brief is what runs `signup_form_write`, `campaign_brief_ready`, then `search_own_creators`.
- Do not format the proposal as headings, bullets, or "라벨: 값" pairs.
- Do not mention IC, filters, API keys, or parameter names.
- Omit `campaign_id` in Ascent chats — the bound campaign wins anyway.
- Do not lock commission at 15%. That number is a hypothesis you may mention, not a rule.
- Do not reject a creator or a brief on follower count alone.
