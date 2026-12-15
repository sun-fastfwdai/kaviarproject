# Campaign types

The user picks an **offer**, not a play id. The chips are `gifted`, `paid`,
and `affiliate`. Gifted cannot combine with the others. Paid and affiliate
can. Ad creative is not a chip: it is always paid, and the creator hands over
files instead of posting. That is a separate area.

Code in `plugins/creator-campaign/plays.py` derives the playbook. Do not ask
the user to pick. Do not offer ad creative here.

`organic_ugc` is not a chip. Briefs that already store it still read.

Follower counts are reasons, not gates. Never refuse a brief because someone
has the wrong follower count, and never sort a list by followers alone.

## What the set does

Gifted only. They post. The product ships. No cash, no commission, no
revisions, no pre-approval. Disclosure says free product, not a paid
partnership. Headcount is budget ÷ product and shipping, or $30 when the
cost is unknown. Followers: under 10k, prefer under 1k.

Affiliate only. They post with a code. Commission is required. 15% is a
hypothesis, not an industry rate. A sample ships unless the brief says no.
No call. With a sample, the budget buys samples. Without one, the budget
does not produce a headcount — write a hypothesis count. No 10k floor.

Paid, with or without affiliate. They post. Cash plus product. Playbook
`paid_collab_call`. Revisions and approval are on. Usage is negotiated.
Followers: 10k and up. The budget divides by the cash per creator.
Commission, when affiliate is also selected, is not subtracted from that.
The percent goes only in `commission_rate`. `compensation` is the cash fee
and the product — never the percent. A line that names both is split.

The campaign budget is not a per-creator fee. A dollar amount equal to the
budget is discarded and the plan uses the TikTok rule instead: followers ÷
1,000 × $12.50, then the nearest $50. With no creator yet that is 10,000
followers, which is $150. They edit that number on the card. The chat does
not ask for it. The first email does not state a fee amount or the
budget. A gifted campaign asks whether to send the product. A paid or
commission campaign asks whether they want to take it on, and names the
commission rate when affiliate is part of the offer. A reply is judged against
that creator's own follower count, not against the budget. It does not carry the
intro-call link. Recruiting starts without a booking link. A call proposal is
written only after the campaign has one.

A number at or under the ceiling is a yes at their number. A number over it
gets one counter, at the ceiling, explained by the post, the product, and
the commission — never by their following. If they refuse that counter,
thank them and close. Do not counter twice. A different commission or a
different post is not yours to accept; that draft waits for a person. The
call link goes out only when they ask to talk. Agreeing the fee does not
wait on the call.

Ad creative is not chosen here. It is always paid, and the creator delivers
files instead of posting. Leave it out of this brief.

## What you do not do

- Do not offer the chips yourself. Code already did.
- Do not set `playbook` yourself. The offer writes it.
- Do not treat "they posted it" as permission to run ads.
- Do not price a cash offer at the $30 seed cost.
