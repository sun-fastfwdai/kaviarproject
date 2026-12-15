---
name: creator-sourcing
description: Creator sourcing from a final campaign brief — one query per keyword against the TikTok graph we collected ourselves, as many candidates as the plan emails filed on the board as 선정 대기, a budget-derived target, and auto-relax when filters come up empty.
version: 0.5.0
author: sunchoi
license: MIT
platforms: [linux, macos, windows]
metadata:
  hermes:
    tags: [marketing, influencer, sourcing, tiktok, own-graph]
    category: productivity
---

# Creator Sourcing Skill

Use this once the campaign brief is **final and confirmed** (see
`creator-campaign`). The first Okay on the proposal only creates the brief;
the user's Okay on the brief runs this search, in that turn. The brief's approved criteria are turned into a search by code — you
never write filter keys. Candidates come from **our own collected TikTok
graph** (`search_own_creators`): no external API, no credits, and the email is
already on the row when we have it.

There is no swipe deck and no lookalike loop any more. What it finds lands on
the card as 선정 대기 (pending). The user reviews them one by one, or asks the
screen to select all. You never like or pass a candidate. Your job is to run
the search, say what it found per keyword, and — when the tool auto-relaxed —
say what it loosened so the board is not empty.

## When to Use

- When the user confirms the brief (their Okay on the brief, not on the proposal).
- "더 찾아줘", "다른 키워드로", "지역 넓혀서" — any follow-up on a sourcing run.
- "지금 몇 명이야?", "목표가 왜 12명이야?" — the target and how it was built.
- Funnel model questions: "nano 회신율 얼마로 보고 있어?", "12%로 바꿔".

## Prerequisites

- A final brief (`campaign_brief_get` → `status: final`).
- The campaign in `recruiting`: `campaign_brief_ready` moves it there, and
  only when the user confirms the brief. A search on a `draft` campaign is
  refused with `brief_not_confirmed`.

## Procedure

1. **Search.** Call `search_own_creators`. It reads the brief for the tier
   band, the market and the keywords, runs **one query per keyword** (bio
   keywords and hashtags) plus one for the bare pool, and files the best
   people it finds as this campaign's candidates — **as many as the plan
   sends emails**, because everyone past that is never contacted. A list the
   size of the target is the normal result. Anyone already on the board is
   skipped, so calling it again after the user has passed on some brings the
   next ones down. For seeding the smallest accounts come first. It returns:
   - `target` — tier, partners the budget buys, and the candidate count that
     yields them at the tier's collaboration rate. Quote it in one line
     ("예산 → 파트너 N명 → 후보 M명 목표").
   - `perCombo` — how many each keyword found. This is the only thing that
     tells the user which word to change. Name the keywords in plain words.
   - `relaxed` — filters the tool loosened on its own when a paid tier band
     came up short (팔로워 범위 확대 → UGC 분류 조건 해제). Say each one in
     plain words when the list is non-empty.
   - `notSearched.content_keywords` — our data is account-level, there are no
     captions, so the content-keyword axis was not searched. Say so when you
     report the numbers; do not present it as searched.
   - `withEmail` — how many arrived with an address.
   END THE TURN after reporting. Selection happens on the card. You do not swipe.

   - `brief_not_final` → there is no confirmed brief. Back to
     `creator-campaign`; do not search.
   - `budget_required` → convert the brief budget to USD and retry.
   - `graph_unavailable` → the collected tables are not reachable from this
     chat. Say the search cannot run right now. Never invent candidates.

2. **Shortfall after auto-relax.** When `shortfall > 0` even after `relaxed`,
   the collected graph simply does not have more people in that band. Report
   the count, what was relaxed, and that the rest are missing. **Do not invent
   candidates and never change the budget.** Do not ask the user which filter
   to loosen — the tool already walked the ladder. Offer to try different
   keywords (`keywords` on the next call) or start with what we have.

3. **Enough found.** Report the count, how many have an email, and which
   keywords found them (and what was relaxed, if anything). Then stop — they
   are 선정 대기. The user picks on the card (or asks the screen to select
   all), and the bottom bar starts recruiting when at least one is selected.

4. **Follow-ups.** "더 찾아줘" on a board that is already the size of the
   target searches nothing and says so — there is no room until the user
   passes on someone. Once they have, re-running refills the gap with the
   next people down. Already-filed candidates always stay.

5. **Funnel model.** When asked how a target was computed, read
   `funnel_model_get` and explain in two sentences — never a table in chat.
   Change numbers only after the user confirms, via `funnel_model_update`
   with a `note` saying why. Once a campaign has real sends and replies, the
   observed reply rate is what to record.

## Pitfalls

- Never paste raw creator rows or filter JSON into your reply. Use the keyword
  labels and the counts.
- Never select or pass a candidate yourself. There is no tool for it; the
  board is where the user does it.
- Do not ask the user which filter to loosen after a search — the tool already
  auto-relaxes. Report `relaxed` instead.
- `calculate_top_up` and `process_swipe_feedback` are legacy hooks from the
  swipe era. They are harmless to call but tell you nothing the board does
  not; prefer `campaign_board_get` for "how many so far".
- Recent-90-days posting, 3-month growth and the engagement floor are locked
  by code. Never offer to relax them.
- `extract_brand_signals` is optional context; it does not unlock searching.

## Verification

- After a search, `campaign_board_get` shows the new rows as 선정 대기 on the
  user's side, and `counts.select` equals what the search added minus what
  the user has already picked or passed.
