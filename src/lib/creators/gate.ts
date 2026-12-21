import "server-only";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "../db";
import type { CreatorEventKind } from "../db/schema";
import { record } from "./events";
import { onCampaign } from "./on";

/**
 * The launch check: thirteen steps between "send" and "a video came in", each proved by something that was written when it happened.
 * A step nobody has reached yet is open, not failed. Three of them are a person's judgement and are ticked by hand.
 */
export const GATE = ["send", "deliver", "render", "open", "click", "land", "signup", "confirm", "guideline", "ugc", "draft", "agent_send", "reply"] as const;
export type GateKey = (typeof GATE)[number];
export type GateRow = { key: GateKey; name: string; state: "ok" | "open" | "bad"; count: string; note: string | null; tick: boolean };
export const BY_HAND = ["render", "confirm", "draft"] as const satisfies readonly GateKey[];
const SPOT = 20; // how many of the agent's emails a person reads before it is trusted

const V = schema.creatorEvents, CI = schema.campaignInfluencers, I = schema.influencers, Camp = schema.kayCampaigns, Deal = schema.campaignInfluencerDeals, M = schema.emailMessages, T = schema.emailThreads, D = schema.outreachDrafts;
const KINDS: CreatorEventKind[] = ["sent", "delivered", "bounced", "opened", "clicked", "landed", "signed_up", "confirmed", "guideline_sent", "guideline_read", "ugc_submitted", "agent_drafted", "agent_sent", "reply_read", "checked"];
const READ: Record<string, string> = { accepted: "yes", will_complete: "will sign up", counter: "asked for more", question: "asked", declined: "no", unclear: "unclear", unsubscribed: "stop" };

export async function launchGate(brandId: string, campaignId: string): Promise<GateRow[] | null> {
  const [camp] = await db.select({ id: Camp.id }).from(Camp).where(and(eq(Camp.id, campaignId), eq(Camp.brandId, brandId))).limit(1);
  if (!camp) return null;
  const [events, people, mail, sentByAgent] = await Promise.all([
    db.select({ kind: V.kind, person: V.campaignInfluencerId, creator: V.creatorId, key: V.dedupeKey, meta: V.meta }).from(V).where(and(eq(V.campaignId, campaignId), inArray(V.kind, KINDS))),
    db.select({ id: CI.id, email: I.email, form: Deal.formCompletedAt }).from(CI).innerJoin(I, eq(I.id, CI.influencerId)).leftJoin(Deal, eq(Deal.campaignInfluencerId, CI.id)).where(and(eq(CI.campaignId, campaignId), onCampaign)),
    db.select({ person: T.campaignInfluencerId, id: M.id, direction: M.direction }).from(M).innerJoin(T, eq(T.id, M.threadId)).innerJoin(CI, eq(CI.id, T.campaignInfluencerId)).where(and(eq(CI.campaignId, campaignId), inArray(M.direction, ["inbound", "outbound"]))),
    // Nothing may leave without a person's yes: every email the agent wrote that went out must carry who approved it.
    db.select({ id: D.id, by: D.approvedBy }).from(D).where(and(eq(D.campaignId, campaignId), eq(D.status, "sent"), sql`exists (select 1 from creator_events e where e.dedupe_key = 'agent_drafted:' || ${D.id}::text)`)),
  ]);
  const who = (kinds: CreatorEventKind[]) => new Set(events.filter((e) => kinds.includes(e.kind)).map((e) => e.person ?? e.creator).filter(Boolean) as string[]);
  const join = (...sets: Iterable<string>[]) => new Set(sets.flatMap((s) => [...s]));
  const wrote = mail.filter((m) => m.direction === "inbound"), heard = new Set(wrote.map((m) => m.person)), out = new Set(mail.filter((m) => m.direction === "outbound").map((m) => m.person));
  const signed = join(who(["signed_up"]), people.filter((p) => p.form).map((p) => p.id)), landed = join(who(["landed"]), signed), clicked = join(who(["clicked"]), landed);
  // Our first emails carry no hidden picture that reports back, so "opened" is the least it can be: they pressed something or answered.
  const opened = join(who(["opened"]), clicked, heard), sent = join(who(["sent"]), out), bounced = who(["bounced"]), confirmed = who(["confirmed"]), read = who(["guideline_read"]), briefed = join(who(["guideline_sent"]), read), ugc = who(["ugc_submitted"]);
  const drafted = events.filter((e) => e.kind === "agent_drafted").length;
  const spot = events.filter((e) => e.kind === "checked" && e.key.startsWith("checked:draft:")), asWritten = spot.filter((e) => !(e.meta as { edited?: boolean; discarded?: boolean }).edited && !(e.meta as { discarded?: boolean }).discarded).length;
  const reads = events.filter((e) => e.kind === "reply_read"), missed = Math.max(0, wrote.length - reads.length), loose = sentByAgent.filter((d) => !d.by).length;
  const ticked = (key: GateKey) => events.some((e) => e.kind === "checked" && e.key === tickKey(campaignId, key));
  const mix = [...reads.reduce((m, e) => { const r = READ[String((e.meta as { read?: string }).read)] ?? "unclear"; return m.set(r, (m.get(r) ?? 0) + 1); }, new Map<string, number>())].map(([r, n]) => `${n} ${r}`).join(" · ");
  const reach = people.filter((p) => p.email).length, n = (x: number) => x.toLocaleString("en-US"), of = (a: number, b: number) => `${n(a)}/${n(b)}`;
  const row = (key: GateKey, name: string, ok: boolean, count: string, note: string | null = null, bad = false): GateRow => ({ key, name, state: bad ? "bad" : ok ? "ok" : "open", count, note, tick: (BY_HAND as readonly string[]).includes(key) });
  return [
    row("send", "Email sent", sent.size > 0, of(sent.size, reach)),
    row("deliver", "Email arrived", sent.size > bounced.size, of(Math.max(0, sent.size - bounced.size), sent.size), bounced.size ? `${n(bounced.size)} bounced` : null, bounced.size > 0 && bounced.size * 20 > sent.size),
    row("render", "Looks right on a phone", ticked("render"), "", null),
    row("open", "Opened", opened.size > 0, of(opened.size, sent.size), "At least: pressed a link or answered"),
    row("click", "Pressed the link", clicked.size > 0, of(clicked.size, sent.size)),
    row("land", "Reached the sign-up form", landed.size > 0, of(landed.size, clicked.size)),
    row("signup", "Signed up", signed.size > 0, of(signed.size, landed.size)),
    row("confirm", "Told what happens next", ticked("confirm") && confirmed.size > 0, of(confirmed.size, signed.size)),
    row("guideline", "Read the brief", read.size > 0, of(read.size, briefed.size)),
    row("ugc", "Sent a video in", ugc.size > 0, of(ugc.size, signed.size)),
    row("draft", "Agent’s drafts are good", ticked("draft") || spot.length >= SPOT && asWritten * 10 >= spot.length * 9, `${n(asWritten)}/${n(spot.length)}`, drafted ? `Sent as written. ${n(Math.min(spot.length, SPOT))} of ${SPOT} checked` : null),
    row("agent_send", "Nothing sent without a yes", sentByAgent.length > 0 && !loose, `${n(sentByAgent.length - loose)}/${n(sentByAgent.length)}`, loose ? `${n(loose)} left without approval` : null, loose > 0),
    row("reply", "Replies read and sorted", reads.length > 0 && !missed, of(Math.min(reads.length, wrote.length), wrote.length), missed ? `${n(missed)} not read` : mix || null, missed > 0),
  ];
}

const tickKey = (campaignId: string, key: GateKey) => `checked:gate:${key}:${campaignId}`;
/** A person looked, and it is right. Pressing again takes the tick back. */
export async function tickGate(brandId: string, campaignId: string, key: GateKey, on: boolean, by: string): Promise<boolean> {
  if (!(BY_HAND as readonly string[]).includes(key)) return false;
  const [camp] = await db.select({ id: Camp.id }).from(Camp).where(and(eq(Camp.id, campaignId), eq(Camp.brandId, brandId))).limit(1);
  if (!camp) return false;
  if (on) await record({ kind: "checked", key: `gate:${key}:${campaignId}`, campaignId, meta: { by } });
  else await db.delete(V).where(eq(V.dedupeKey, tickKey(campaignId, key)));
  return true;
}
