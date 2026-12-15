---
name: creator-ops-status
description: Answer campaign status questions — how many emails went out today, how many replies came in, who replied, who we emailed. Use when the user asks 몇 통, 누구, 답장, 오늘 발송, who wrote back.
version: 0.1.0
author: sunchoi
---

# Campaign status questions

The board is whose turn it is. It is not the answer to "what happened today."
For how-many / who / what-came-in, call `outreach_pulse_get` and answer from
that payload. Name handles. Never say the list is hidden.

Pulse and the board read the database. Gmail push writes a reply when it
arrives. `awaitingReply` is who we emailed with no inbound row yet.

## When to use

- 오늘 몇 통 보냈어 / how many emails went out
- 답장 몇 개 왔어 / any replies
- 누구한테 왔어 / who wrote back
- 누구한테 보냈어 / who did we email

## Do

1. `outreach_pulse_get`.
2. Answer the question they asked, in one or two sentences, with the numbers
   and the names from `sent` / `inbound`.
3. If they asked who, list the handles. A snippet is fine if they ask what
   someone said.

## Do not

- Answer from leftover send slots (`remainingToday`). That is not sent.
- Say you cannot see names because the board forbids pasting the list.
- Offer to draft a reply unless they asked for a draft.
- Call `campaign_board_get` instead of pulse for these questions.

## Examples

- "오늘 몇 통?" → `오늘 11통 보냈어요. 전부 첫 메일이에요.`
- "답장 몇 개?" → `DB에 답장 4통. glam._diaries, heather.heiser.ugc, aliasy_syy, askmims. 아직 없는 사람 N명.`
- "누구한테 왔어?" → name the `inbound` handles. Add the `read` if it helps
  (수락 / 질문 / 카운터).
