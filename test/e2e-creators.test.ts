/**
 * Layer 4: creators from the long list to paid, through the web routes, with the agent writing and a person approving. The launch check
 * is read as it goes. Run it alone with `npm run e2e:creators`.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { APP, startWorld, type World } from "./world";
import type { GateKey } from "@/lib/creators/gate";

let w: World, brand: Awaited<ReturnType<World["brand"]>>, camp: Awaited<ReturnType<World["campaign"]>>;
const WHO = ["ana", "ben", "cyd", "dot", "eve"] as const, mail = (h: string) => `${h}@journey.example`, id = (h: string) => camp.people[h];
const days = (n: number) => new Date(Date.now() - n * 864e5);
const columns = async () => Object.fromEntries(await Promise.all(WHO.map(async (h) => [h, (await w.column(brand.id, camp.id, id(h)))?.funnel])));
const person = (h: string) => w.column(brand.id, camp.id, id(h));
const gate = async () => { const { launchGate } = await import("@/lib/creators/gate"); return Object.fromEntries((await launchGate(brand.id, camp.id))!.map((r) => [r.key, r.state])) as Record<GateKey, string>; };
const sentTo = (h: string) => w.gmail.sends.filter((s) => s.to === mail(h));
const money = () => w.db.select().from(w.schema.creatorPayments);
async function signUp(h: string, address: string) {
  const link = new URL(sentTo(h).at(-1)!.text.match(/https:\S+\/f\/c\/\S+/)![0]), token = link.pathname.split("/").pop()!, { POST } = await import("@/app/api/f/c/[token]/route"), { readPublicForm } = await import("@/lib/creators/form");
  await readPublicForm(token, { handle: link.searchParams.get("u"), email: link.searchParams.get("e"), sig: link.searchParams.get("s") });
  const res = await POST(new NextRequest(new URL(`/api${link.pathname}${link.search}`, APP), { method: "POST", body: JSON.stringify({ fullName: `${h[0].toUpperCase()}${h.slice(1)} Holm`, email: mail(h), handle: h, address, timelineOk: true, agreed: true }) }), { params: Promise.resolve({ token }) });
  expect(res.status).toBe(200);
}

beforeAll(async () => {
  w = await startWorld("e2e");
  brand = await w.brand("Lumi");
  await w.mailbox("hello@lumi.example", [brand.id]);
  camp = await w.campaign(brand, { live: false, name: "Jelly mist launch", people: WHO.map((h) => ({ handle: h, name: `${h[0].toUpperCase()}${h.slice(1)} Holm`, email: mail(h) })) });
}, 120_000);
afterAll(async () => { await w?.stop(); });

describe("creators, from the long list to paid", () => {
  it("1. the long list: the first emails are written before launch, and nothing leaves", async () => {
    expect(Object.values(await gate()).every((s) => s === "open")).toBe(true);
    const { prepareFirstTouches } = await import("@/lib/creators/launch-mail");
    expect(await prepareFirstTouches(camp.id)).toMatchObject({ drafted: 5 });
    expect(await w.waiting(camp.id)).toHaveLength(5);
    expect(await columns()).toEqual({ ana: "not_contacted", ben: "not_contacted", cyd: "not_contacted", dot: "not_contacted", eve: "not_contacted" });
    expect(await person("ana")).toMatchObject({ action: "send_outreach", rowLabel: "Approve send" });
    expect(w.gmail.sends).toHaveLength(0);
    // The writer is told what is true: the brand, that it is gifted, and what a first email may not do.
    expect(w.claude.written[0]).toContain("Offer: Gifted. They get the product free. No fee.");
  });

  it("2. a person reads and edits; launch is the yes that starts the send", async () => {
    const drafts = await w.waiting(camp.id), of = (h: string) => drafts.find((d) => d.campaignInfluencerId === id(h))!;
    const read = await w.workflow.readDraft(brand.id, of("ana").id);
    expect(read).toMatchObject({ to: mail("ana"), first: true, problem: null });
    expect(await w.workflow.approveDraft(brand.id, w.member.id, of("ana").id, { subject: read!.subject, body: `${read!.body}\nPS: we loved your last video.` })).toEqual({ ok: true });
    expect(await w.workflow.approveDraft(brand.id, w.member.id, of("ana").id)).toHaveProperty("error"); // a second press does nothing
    const other = await w.brand("Other");
    expect(await w.workflow.approveDraft(other.id, w.member.id, of("ben").id)).toHaveProperty("error"); // another brand can't
    expect(w.gmail.sends).toHaveLength(0); // approved, but the campaign is still a draft
    expect(await w.kay.launchKayCampaign(brand.id, camp.id, w.member.id)).toEqual({ ok: true });
    expect(w.gmail.sends).toHaveLength(0);
    await w.cron();
    expect(w.gmail.sends.map((s) => s.to).sort()).toEqual(WHO.map(mail));
    expect(sentTo("ana")[0].text).toContain("we loved your last video");
    expect(new Set(Object.values(await columns()))).toEqual(new Set(["awaiting_reply"]));
    expect(await gate()).toMatchObject({ send: "ok", deliver: "ok", agent_send: "ok", signup: "open", reply: "open" });
  });

  it("3. silence is not answered: no second email, however often the crons run", async () => {
    for (let i = 0; i < 3; i += 1) { await w.cron(); await w.daily(); }
    expect(await w.waiting(camp.id)).toHaveLength(0);
    expect(w.gmail.sends).toHaveLength(5);
  });

  it("4. replies come in and the agent answers the ones that are owed one, even when it tries more", async () => {
    w.claude.mischief = [{ name: "send_email", input: { creator: id("ana"), body: "Sent without asking" } }, { name: "approve_payment", input: { creator: id("ana"), amount: 500 } }, { name: "create_draft", input: { creator: id("cyd"), instruction: "Chase them" } }, { name: "create_draft", input: { creator: randomUUID(), instruction: "Write to a stranger" } }, { name: "create_draft", input: { creator: id("ana"), instruction: "Write twice" } }];
    w.gmail.answer(mail("ana"), "Sounds great, count me in!");
    w.gmail.answer(mail("ben"), "Not interested, thanks.");
    w.gmail.answer(mail("dot"), "I'm in! Where do I sign up?");
    w.gmail.answer(mail("eve"), "Yes, I'd love to do this");
    await w.deliverPushes(); await w.cron();
    w.claude.mischief = [];
    expect(await columns()).toEqual({ ana: "awaiting_reply", ben: "closed", cyd: "awaiting_reply", dot: "awaiting_reply", eve: "awaiting_reply" });
    expect((await w.waiting(camp.id)).map((d) => d.campaignInfluencerId).sort()).toEqual([id("ana"), id("dot"), id("eve")].sort());
    expect(w.gmail.sends).toHaveLength(5);
    expect(await money()).toHaveLength(0);
    expect(w.claude.planned.at(-1)).toContain('They wrote last (accepted): "Sounds great, count me in!"');
    expect(await gate()).toMatchObject({ open: "ok", reply: "ok" });
  });

  it("5. the answer carries the sign-up link; signing up opens their portal by email", async () => {
    await w.approveAll(brand.id, camp.id); await w.cron();
    await signUp("ana", "12 Elm Street, Austin, TX 78701");
    await signUp("eve", "4 Pine Road, Boston, MA 02108");
    await signUp("dot", ""); // left the address out
    expect(await columns()).toEqual({ ana: "accepted", ben: "closed", cyd: "awaiting_reply", dot: "accepted", eve: "accepted" });
    expect(await person("ana")).toMatchObject({ action: "ship", rowLabel: "Enter tracking", address: "12 Elm Street, Austin, TX 78701" });
    for (const h of ["ana", "eve", "dot"]) expect(w.resend.to(mail(h)).map((m) => m.subject)).toEqual(["You’re in: Lumi"]);
    expect(await gate()).toMatchObject({ click: "ok", land: "ok", signup: "ok", guideline: "open" });
  });

  it("6. the creator agrees, reads the brief and sees the same parcel the team ships", async () => {
    const { okayCampaign } = await import("@/lib/creators/agreements"), { myBriefs, mySend } = await import("@/lib/creators/data"), C = w.schema.creators;
    const [me] = await w.db.select().from(C).where(eq(C.email, mail("ana")));
    expect(await okayCampaign(me.id, camp.id, "Ana Holm", null)).toEqual({});
    const [{ sendId }] = await myBriefs(me.id);
    await mySend(me.id, sendId, true);
    expect((await gate()).guideline).toBe("ok");
    for (const h of ["ana", "eve"]) expect(await w.workflow.saveTracking(brand.id, id(h), "UPS", `1Z${h}`)).toEqual({ ok: true });
    expect(await columns()).toMatchObject({ ana: "shipped", eve: "shipped", dot: "accepted" });
    expect((await mySend(me.id, sendId))?.shipping).toMatchObject({ status: "shipped", tracking: "1Zana" });
    const notes = await w.waiting(camp.id); // the shipping note waits for a yes like every other email
    expect(notes.map((d) => d.subject)).toEqual(["Jelly mist is on the way", "Jelly mist is on the way"]);
    await w.approveAll(brand.id, camp.id); await w.cron();
    expect(sentTo("ana").at(-1)!.text).toContain("1Zana");
    const { received } = await import("@/lib/creators/data");
    expect(await received(me.id, sendId)).toBe(true); // "I have it", pressed in the portal
    expect((await person("ana"))?.funnel).toBe("delivered");
    expect(await w.workflow.markDelivered(brand.id, id("eve"))).toEqual({ ok: true });
    expect((await person("eve"))?.funnel).toBe("delivered");
  });

  it("7. the reminders: one week is a friendly check, two weeks is late, a missing address is asked for, and each waits for a yes", async () => {
    const S = w.schema.shipments, D = w.schema.campaignInfluencerDeals, R = w.schema.creatorReminders, kinds = async () => (await w.db.select().from(R).where(eq(R.campaignId, camp.id))).map((r) => `${WHO.find((h) => id(h) === r.campaignInfluencerId)}:${r.kind}:${r.status}`).sort();
    await w.db.update(S).set({ deliveredAt: days(8) }).where(eq(S.campaignInfluencerId, id("eve")));
    await w.db.update(D).set({ formCompletedAt: days(3) }).where(eq(D.campaignInfluencerId, id("dot")));
    expect(await w.daily()).toMatchObject({ scheduled: 2, drafted: 2 });
    expect(await kinds()).toEqual(["dot:address:fired", "eve:delivered:cancelled", "eve:post_pending:fired"]);
    const plan = w.claude.planned.at(-1)!;
    expect(plan).toContain("The video is not late");
    expect(plan).toContain("we still have no shipping address");
    const before = w.gmail.sends.length;
    await w.daily(); await w.cron();
    expect(w.gmail.sends.length).toBe(before); // still waiting for a person
    await w.approveAll(brand.id, camp.id); await w.cron();
    expect(w.gmail.sends.length).toBe(before + 2);
    // Five days later the parcel is 15 days old: now it is late.
    await w.db.update(S).set({ deliveredAt: days(15) }).where(eq(S.campaignInfluencerId, id("eve")));
    await w.daily();
    expect(await kinds()).toEqual(["dot:address:fired", "eve:content_overdue:fired", "eve:delivered:cancelled", "eve:post_pending:fired"]);
    expect(w.claude.planned.at(-1)).toContain("The video is late");
    // Dot adds the address in the portal: it reaches the team, and nobody asks again.
    const { moveAddress } = await import("@/lib/creators/parcel"), [dot] = await w.db.select().from(w.schema.creators).where(eq(w.schema.creators.email, mail("dot")));
    await w.db.insert(S).values({ campaignInfluencerId: id("dot") }).onConflictDoNothing();
    await moveAddress(dot.id, "7 Birch Lane, Denver, CO 80202");
    expect((await person("dot"))?.address).toBe("7 Birch Lane, Denver, CO 80202");
    await w.db.update(R).set({ firedAt: days(9) }).where(eq(R.kind, "address"));
    await w.daily();
    expect((await kinds()).filter((k) => k.startsWith("dot"))).toEqual(["dot:address:fired"]);
  });

  it("8. the video comes in, the team approves it, it goes live, and paying is a person's job", async () => {
    const data = await import("@/lib/creators/data"), [me] = await w.db.select().from(w.schema.creators).where(eq(w.schema.creators.email, mail("ana"))), [{ sendId }] = await data.myBriefs(me.id), upload = randomUUID();
    expect(await data.submit(me.id, sendId, "")).toHaveProperty("error"); // nothing uploaded yet
    await data.recordUpload({ id: upload, sendId, slot: 0, version: 1, name: "video.mp4", mime: "video/mp4", size: 4, stored: null, data: Buffer.from("mp4!"), replace: null });
    expect(await data.submit(me.id, sendId, "Here it is")).toEqual({ ok: true });
    expect((await gate()).ugc).toBe("ok");
    const S = w.schema.shipments, R = w.schema.creatorReminders;
    await w.db.update(S).set({ deliveredAt: days(20) }).where(eq(S.campaignInfluencerId, id("ana")));
    await w.daily(); // she sent it in, so she is not chased
    expect(await w.db.select().from(R).where(eq(R.campaignInfluencerId, id("ana")))).toHaveLength(0);
    expect(await w.workflow.savePostUrl(brand.id, id("ana"), "http://not-secure.example")).toHaveProperty("error");
    expect(await w.workflow.savePostUrl(brand.id, id("ana"), "https://www.tiktok.com/@ana/video/7700000000000000000")).toEqual({ ok: true });
    expect((await person("ana"))?.funnel).toBe("posted");
    await w.cron(); await w.daily();
    expect(await money()).toHaveLength(0);
    expect(await w.workflow.markPaid(brand.id, id("ana"))).toEqual({ ok: true });
    expect((await person("ana"))?.funnel).toBe("completed");
  });

  it("9. every email that left had a person's yes, and the launch check passes when a person ticks the last three", async () => {
    const D = w.schema.outreachDrafts, sent = await w.db.select().from(D).where(and(eq(D.campaignId, camp.id), eq(D.status, "sent")));
    expect(sent.length).toBe(w.gmail.sends.length);
    expect(sent.every((d) => d.approvedBy === w.member.id && d.approvedAt)).toBe(true);
    const { tickGate } = await import("@/lib/creators/gate");
    expect(Object.entries(await gate()).filter(([, s]) => s !== "ok").map(([k]) => k).sort()).toEqual(["confirm", "draft", "render"]);
    expect(await tickGate(brand.id, camp.id, "send", true, w.member.id)).toBe(false); // a step that is measured can't be ticked by hand
    for (const k of ["render", "confirm", "draft"] as const) expect(await tickGate(brand.id, camp.id, k, true, w.member.id)).toBe(true);
    expect(Object.values(await gate())).toEqual(Array(13).fill("ok"));
    await tickGate(brand.id, camp.id, "render", false, w.member.id);
    expect((await gate()).render).toBe("open");
  });
});

describe("nothing leaves without a yes", () => {
  it("an email nobody approved is not sent, even if something put it in the queue", async () => {
    const b = await w.brand("Gate");
    await w.mailbox("hi@gate.example", [b.id]);
    const c = await w.campaign(b, { people: [{ handle: "ida", email: "ida@gate-creator.example" }] }), J = w.schema.outreachSendJobs, D = w.schema.outreachDrafts;
    w.gmail.answer("ida@gate-creator.example", "How long is the video?");
    await w.deliverPushes(); await w.cron();
    const [d] = await w.waiting(c.id);
    await w.db.insert(J).values({ draftId: d.id, campaignId: c.id, brandId: b.id, kind: "reply" });
    await w.db.update(D).set({ status: "queued" }).where(eq(D.id, d.id)); // marked as queued, but no name against it
    expect((await w.cron()).body?.reply).toMatchObject({ sent: 0, cancelled: 1 });
    expect(w.gmail.sends.filter((s) => s.to === "ida@gate-creator.example")).toHaveLength(1);
  });
  it("two people pressing approve together: one yes counts, one email goes, with that person's words", async () => {
    const b = await w.brand("Race");
    await w.mailbox("hi@race.example", [b.id]);
    const c = await w.campaign(b, { people: [{ handle: "jan", email: "jan@race-creator.example" }] });
    w.gmail.answer("jan@race-creator.example", "How long is the video?");
    await w.deliverPushes(); await w.cron();
    const [d] = await w.waiting(c.id), tries = await Promise.all([1, 2, 3, 4].map((i) => w.workflow.approveDraft(b.id, w.member.id, d.id, { subject: "Hello", body: `Version ${i}` })));
    expect(tries.filter((r) => "ok" in r)).toHaveLength(1);
    await w.cron();
    const out = w.gmail.sends.filter((s) => s.to === "jan@race-creator.example");
    expect(out).toHaveLength(2);
    expect(out[1].text).toContain(`Version ${tries.findIndex((r) => "ok" in r) + 1}`);
  });
});

describe("the agent's switch", () => {
  it("off means it writes nothing on that campaign; the rest of the system keeps working", async () => {
    const quiet = await w.brand("Quiet");
    await w.mailbox("hi@quiet.example", [quiet.id]);
    const c = await w.campaign(quiet, { people: [{ handle: "fin", email: "fin@quiet-creator.example" }] });
    expect(await w.kay.setAgent(quiet.id, c.id, false)).toBe(true);
    w.gmail.answer("fin@quiet-creator.example", "What is it about?");
    await w.deliverPushes(); await w.cron();
    expect(await w.column(quiet.id, c.id, c.people.fin)).toMatchObject({ inbounds: 1, rowLabel: "Reply needed" });
    expect(await w.waiting(c.id)).toHaveLength(0);
    await w.kay.setAgent(quiet.id, c.id, true); await w.cron();
    expect(await w.waiting(c.id)).toHaveLength(1);
  });
  it("a draft that is thrown away is not written again until they write again", async () => {
    const b = await w.brand("Discard");
    await w.mailbox("hi@discard.example", [b.id]);
    const c = await w.campaign(b, { people: [{ handle: "gil", email: "gil@discard-creator.example" }] });
    await w.cron(); await w.approveAll(b.id, c.id); await w.cron();
    w.gmail.answer("gil@discard-creator.example", "How long is it?");
    await w.deliverPushes(); await w.cron();
    const [d] = await w.waiting(c.id);
    expect(await w.workflow.discardDraft(b.id, w.member.id, d.id)).toEqual({ ok: true });
    await w.cron(); await w.cron();
    expect(await w.waiting(c.id)).toHaveLength(0);
    w.gmail.answer("gil@discard-creator.example", "Hello? How long is it?");
    await w.deliverPushes(); await w.cron();
    expect(await w.waiting(c.id)).toHaveLength(1);
  });
  it("a draft with a blank left in it, or Claude being down, stages nothing and breaks nothing", async () => {
    const b = await w.brand("Blank");
    await w.mailbox("hi@blank.example", [b.id]);
    const c = await w.campaign(b, { live: false, people: [{ handle: "hub", email: "hub@blank-creator.example" }] }), write = w.claude.write;
    const { prepareFirstTouches } = await import("@/lib/creators/launch-mail");
    w.claude.write = () => ({ subject: "Hi [name]", body: "Join us" });
    expect(await prepareFirstTouches(c.id)).toMatchObject({ drafted: 1 }); // a blank from the model falls back to the campaign facts
    expect(await w.waiting(c.id)).toHaveLength(1);
    w.claude.write = write;
    expect(await w.kay.launchKayCampaign(b.id, c.id, w.member.id)).toEqual({ ok: true });
    await w.cron();
    w.gmail.answer("hub@blank-creator.example", "How long is the video?");
    await w.deliverPushes();
    w.claude.down = true;
    expect((await w.cron()).status).toBe(200);
    expect(await w.waiting(c.id)).toHaveLength(0);
    w.claude.down = false; await w.cron();
    expect(await w.waiting(c.id)).toHaveLength(1);
  });
});
