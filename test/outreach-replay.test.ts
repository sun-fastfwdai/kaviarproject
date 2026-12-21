/**
 * Layer 2, and the database half of layer 1: Pub/Sub's notice goes into the real route, the cron reads the mailbox, and the board moves.
 * Run it alone with `npm run outreach:replay`.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { CRON, startWorld, type World } from "./world";

let w: World;
beforeAll(async () => { w = await startWorld("replay"); }, 120_000);
afterAll(async () => { await w?.stop(); });

/** A live campaign whose first emails have been drafted by the agent, approved by a person and sent. */
async function contacted(handles: string[], v: { brand?: string; box?: string } = {}) {
  const tag = Math.random().toString(36).slice(2, 7), brand = await w.brand(v.brand ?? "Lumi"), box = `hello-${tag}@lumi.example`, conn = await w.mailbox(box, [brand.id]);
  const people = handles.map((h) => ({ handle: `${h}_${tag}`, name: h[0].toUpperCase() + h.slice(1), email: `${h}-${tag}@mail.example` }));
  const camp = await w.campaign(brand, { people });
  for (let i = 0; i < Math.ceil(people.length / 4); i += 1) await w.cron();
  await w.approveAll(brand.id, camp.id);
  await w.cron();
  const at = (h: string) => ({ ci: camp.people[`${h}_${tag}`], email: `${h}-${tag}@mail.example` });
  return { brand, box, conn, camp, at };
}
const jobs = (conn: string) => w.db.select().from(w.schema.outreachInboundJobs).where(eq(w.schema.outreachInboundJobs.mailboxConnectionId, conn));

describe("the push route", () => {
  it("turns away anything without our secret, and anything that isn't a notice", async () => {
    const s = await contacted(["ada"]);
    const notice = { emailAddress: s.box, historyId: "2000" };
    expect((await w.push(notice, { auth: null })).status).toBe(401);
    expect((await w.push(notice, { auth: "Bearer wrong" })).status).toBe(401);
    expect((await w.push("not json")).status).toBe(400);
    expect((await w.push({ emailAddress: s.box } as never)).status).toBe(400);
    expect(await jobs(s.conn.id)).toHaveLength(0);
    expect((await w.push(notice, { auth: null, token: "push-secret-for-tests" })).body.queued).toBe(true);
    expect(await jobs(s.conn.id)).toHaveLength(1);
  });
  it("answers 200 for a mailbox that isn't ours, so Pub/Sub doesn't send it again for days", async () => expect(await w.push({ emailAddress: "someone@else.example", historyId: "5" })).toEqual({ status: 200, body: { queued: false, reason: "unknown mailbox" } }));
  it("the crons need their secret too", async () => { expect((await w.cron("Bearer nope")).status).toBe(401); expect((await w.cron(`Bearer ${CRON}`)).status).toBe(200); });
});

describe("a reply, from the notice to the board", () => {
  const CASES = [
    { read: "accepted", said: "Sounds great, count me in!", funnel: "awaiting_reply", label: "Review email", detail: "negotiating", draft: true },
    { read: "declined", said: "Not interested, thanks.", funnel: "closed", label: "Closed", detail: "declined", draft: false },
    { read: "counter", said: "My rate is $300 per video.", funnel: "awaiting_reply", label: "Review email", detail: "negotiating", draft: true },
    { read: "question", said: "How long does the video need to be?", funnel: "awaiting_reply", label: "Review email", detail: "negotiating", draft: true },
    { read: "will_complete", said: "I'll fill out the form tonight.", funnel: "awaiting_reply", label: "Review email", detail: "negotiating", draft: true },
    { read: "unclear", said: "Thanks for the email.", funnel: "awaiting_reply", label: "Review email", detail: "negotiating", draft: true },
  ] as const;
  for (const c of CASES) it(`${c.read} lands in ${c.funnel}`, async () => {
    const s = await contacted(["ben"]), ben = s.at("ben");
    w.gmail.notices = [];
    w.gmail.answer(ben.email, c.said);
    expect(await w.deliverPushes()).toBe(1);
    expect((await jobs(s.conn.id)).map((j) => j.status)).toEqual(["queued"]); // the route only takes a note; nothing is read yet
    expect((await w.messages(ben.ci)).filter((m) => m.direction === "inbound")).toHaveLength(0);
    const sends = w.gmail.sends.length;
    await w.cron();
    const kept = (await w.messages(ben.ci)).filter((m) => m.direction === "inbound");
    expect(kept.map((m) => m.bodyText)).toEqual([c.said]);
    const [e] = await w.db.select().from(w.schema.creatorEvents).where(and(eq(w.schema.creatorEvents.campaignInfluencerId, ben.ci), eq(w.schema.creatorEvents.kind, "reply_read")));
    expect(e.meta).toMatchObject({ read: c.read });
    expect(await w.column(s.brand.id, s.camp.id, ben.ci)).toMatchObject({ funnel: c.funnel, rowLabel: c.label, detail: c.detail, inbounds: 1 });
    // The agent may write an answer. It never sends one.
    expect(await w.waiting(s.camp.id)).toHaveLength(c.draft ? 1 : 0);
    expect(w.gmail.sends.length).toBe(sends);
  });

  it("the same notice ten times is one job and one reply", async () => {
    const s = await contacted(["cai"]), cai = s.at("cai");
    w.gmail.notices = [];
    w.gmail.answer(cai.email, "Count me in!");
    const [notice] = w.gmail.notices;
    for (let i = 0; i < 10; i += 1) await w.push(notice);
    expect(await jobs(s.conn.id)).toHaveLength(1);
    await w.cron();
    await w.push(notice);
    // A later notice about nothing new, and the same history read again, change nothing either.
    await w.push({ ...notice, historyId: String(Number(notice.historyId) + 1) });
    await w.cron();
    expect((await w.messages(cai.ci)).filter((m) => m.direction === "inbound")).toHaveLength(1);
    expect((await w.events(cai.ci)).filter((k) => k === "reply_read")).toHaveLength(1);
    expect(await w.waiting(s.camp.id)).toHaveLength(1);
  });

  it("two notices worked on at the same moment store one reply", async () => {
    const s = await contacted(["dee"]), dee = s.at("dee"), { applyGmailHistory } = await import("@/lib/mail/inbound");
    w.gmail.answer(dee.email, "Count me in!");
    const at = String(w.gmail.mailbox(s.box).history);
    await Promise.all([applyGmailHistory(s.conn.id, at), applyGmailHistory(s.conn.id, at), applyGmailHistory(s.conn.id, at)]);
    expect((await w.messages(dee.ci)).filter((m) => m.direction === "inbound")).toHaveLength(1);
    expect((await w.events(dee.ci)).filter((k) => k === "reply_read")).toHaveLength(1);
  });

  it("several replies inside one notice each reach their own row", async () => {
    const s = await contacted(["eli", "fay", "gus"]);
    w.gmail.answer(s.at("eli").email, "Sounds great, count me in!");
    w.gmail.answer(s.at("fay").email, "No thank you");
    w.gmail.answer(s.at("gus").email, "What are the usage rights?");
    w.gmail.answer(s.at("eli").email, "One more thing, when would it ship?");
    const last = w.gmail.notices.at(-1)!;
    w.gmail.notices = [];
    await w.push(last);
    await w.cron();
    expect(await Promise.all(["eli", "fay", "gus"].map(async (h) => (await w.messages(s.at(h).ci)).filter((m) => m.direction === "inbound").length))).toEqual([2, 1, 1]);
    expect(await Promise.all(["eli", "fay", "gus"].map(async (h) => (await w.column(s.brand.id, s.camp.id, s.at(h).ci))?.funnel))).toEqual(["awaiting_reply", "closed", "awaiting_reply"]);
  });

  it("a creator who answers from another address stays on their own row", async () => {
    const s = await contacted(["hal", "ivy"]);
    w.gmail.answer(s.at("hal").email, "Count me in!", { from: "Hal <hal.private@other.example>" });
    await w.deliverPushes(); await w.cron();
    expect((await w.column(s.brand.id, s.camp.id, s.at("hal").ci))?.inbounds).toBe(1);
    expect((await w.column(s.brand.id, s.camp.id, s.at("ivy").ci))?.inbounds).toBe(0);
  });

  it("mail from strangers is left alone", async () => {
    const s = await contacted(["jon"]), before = await w.db.select().from(w.schema.emailMessages);
    w.gmail.receive({ from: "newsletter@shop.example", to: s.box, subject: "50% off", text: "Count me in!" });
    await w.deliverPushes(); await w.cron();
    expect(await w.db.select().from(w.schema.emailMessages)).toHaveLength(before.length);
  });
});

describe("which mailbox writes, and when", () => {
  it("the mailbox that wrote first keeps the conversation, in the same thread", async () => {
    const brand = await w.brand("Pinned");
    await w.mailbox("one@pin.example", [brand.id]);
    await w.mailbox("two@pin.example", [brand.id], { lastSentAt: new Date(0) });
    const camp = await w.campaign(brand, { people: [{ handle: "kit_pin", email: "kit@pinmail.example" }, { handle: "lou_pin", email: "lou@pinmail.example" }] });
    await w.cron(); await w.approveAll(brand.id, camp.id); await w.cron();
    const firsts = w.gmail.sends.filter((s) => s.to.endsWith("@pinmail.example"));
    expect(new Set(firsts.map((s) => s.from)).size).toBe(2); // two new people: the load is shared
    const kit = firsts.find((s) => s.to === "kit@pinmail.example")!;
    w.gmail.answer("kit@pinmail.example", "How long is the video?");
    await w.deliverPushes(); await w.cron(); await w.approveAll(brand.id, camp.id); await w.cron();
    const back = w.gmail.sends.filter((s) => s.to === "kit@pinmail.example").at(-1)!;
    expect(back).toMatchObject({ from: kit.from, threadId: kit.threadId, subject: `Re: ${kit.subject}` });
    expect(back.headers["In-Reply-To"]).toBeTruthy();
    expect(back.text).toContain("/f/c/"); // the sign-up link goes out with the answer, never with the first email
    expect(kit.text).not.toContain("/f/c/");
    // That mailbox is gone: nobody else picks up the thread, and a person is told.
    w.gmail.answer("kit@pinmail.example", "And when does it ship?");
    await w.deliverPushes(); await w.cron(); await w.approveAll(brand.id, camp.id);
    await w.db.update(w.schema.emailConnections).set({ status: "revoked" }).where(eq(w.schema.emailConnections.email, kit.from));
    const n = w.gmail.sends.length;
    await w.cron();
    expect(w.gmail.sends.length).toBe(n);
    const [returned] = await w.waiting(camp.id);
    expect((await w.workflow.readDraft(brand.id, returned.id))?.problem).toBe("The mailbox that already wrote this creator can no longer send");
  });

  it("first emails leave one at a time, every ten minutes, and stop at the day's limit; answers are not held back", async () => {
    const brand = await w.brand("Paced", { sendsPerBurst: 1, sendEveryMinutes: 10, dailySendLimit: 2 });
    await w.mailbox("slow@pace.example", [brand.id]);
    const camp = await w.campaign(brand, { people: ["a", "b", "c"].map((h) => ({ handle: `${h}_pace`, email: `${h}@pacemail.example` })) });
    const sent = () => w.gmail.sends.filter((s) => s.to.endsWith("@pacemail.example")).length;
    const J = w.schema.outreachSendJobs, tenLater = async () => { await w.db.update(J).set({ availableAt: new Date() }).where(and(eq(J.campaignId, camp.id), eq(J.status, "queued"))); await w.db.update(w.schema.emailMessages).set({ receivedAt: new Date(Date.now() - 11 * 60_000) }).where(eq(w.schema.emailMessages.fromAddr, "slow@pace.example")); };
    await w.cron(); await w.approveAll(brand.id, camp.id);
    expect((await w.cron()).body?.firstTouch).toMatchObject({ sent: 1, deferred: 2 });
    expect((await w.cron()).body?.firstTouch.sent).toBe(0); // ten minutes haven't passed
    await tenLater(); await w.cron();
    expect(sent()).toBe(2);
    await tenLater(); await w.cron();
    expect(sent()).toBe(2);
    expect((await w.db.select().from(J).where(and(eq(J.campaignId, camp.id), eq(J.status, "queued")))).map((j) => j.deferReason)).toEqual(["brand_quota"]);
    w.gmail.answer(w.gmail.sends.find((s) => s.to.endsWith("@pacemail.example"))!.to, "How long is it?");
    await w.deliverPushes(); await w.cron(); await w.approveAll(brand.id, camp.id); await w.cron();
    expect(sent()).toBe(3);
  });

  it("the same person on two campaigns of a brand hears from us once a day", async () => {
    const brand = await w.brand("Twice");
    await w.mailbox("hi@twice.example", [brand.id]);
    const a = await w.campaign(brand, { people: [{ handle: "max_a", email: "max@twicemail.example" }] }), b = await w.campaign(brand, { people: [{ handle: "max_b", email: "MAX@twicemail.example" }] });
    await w.cron(); await w.approveAll(brand.id, a.id); await w.cron(); await w.approveAll(brand.id, b.id);
    expect((await w.cron()).body?.firstTouch).toMatchObject({ sent: 0, deferred: 1 });
    expect(w.gmail.sends.filter((s) => s.to === "max@twicemail.example")).toHaveLength(1);
  });

  it("when Gmail says slow down, everything waits and nothing is lost", async () => {
    const s = await contacted(["zed"]), camp = await w.campaign(s.brand, { people: [{ handle: "nat_rate", email: "nat@ratemail.example" }] });
    await w.cron(); await w.approveAll(s.brand.id, camp.id);
    w.gmail.failSends = [{ status: 403, body: '{"error":{"errors":[{"reason":"userRateLimitExceeded"}]}}' }];
    expect((await w.cron()).body?.firstTouch).toMatchObject({ sent: 0, failed: 0, deferred: 1 });
    await w.db.update(w.schema.outreachSendJobs).set({ availableAt: new Date() }).where(eq(w.schema.outreachSendJobs.campaignId, camp.id));
    expect((await w.cron()).body?.firstTouch.sent).toBe(1);
  });

  const J = () => w.schema.outreachSendJobs, minutesAgo = (campaignId: string) => w.db.update(J()).set({ updatedAt: new Date(Date.now() - 3 * 60_000) }).where(eq(J().campaignId, campaignId));
  it("a send cut off halfway is found in Sent, not sent twice", async () => {
    const s = await contacted(["zoe"]), camp = await w.campaign(s.brand, { people: [{ handle: "oda_cut", email: "oda@cutmail.example" }] });
    await w.cron(); await w.approveAll(s.brand.id, camp.id);
    w.gmail.dropAfterSend = true; // Gmail took it, and the answer never reached us
    expect((await w.cron()).body?.firstTouch).toMatchObject({ sent: 0, failed: 0, deferred: 1 });
    expect((await w.cron()).body?.firstTouch.sent).toBe(0); // too soon to judge
    await minutesAgo(camp.id); await w.cron(); await w.cron();
    expect(w.gmail.sends.filter((x) => x.to === "oda@cutmail.example")).toHaveLength(1);
    expect((await w.column(s.brand.id, camp.id, camp.people.oda_cut))?.funnel).toBe("awaiting_reply");
    expect((await w.db.select().from(J()).where(eq(J().campaignId, camp.id))).map((j) => j.status)).toEqual(["sent"]);
    expect(await w.events(camp.people.oda_cut)).toEqual(expect.arrayContaining(["agent_drafted", "sent", "agent_sent"]));
  });
  it("one Gmail never took is sent again, and only given back to a person after four tries", async () => {
    const s = await contacted(["zia"]), camp = await w.campaign(s.brand, { people: [{ handle: "ola_down", email: "ola@downmail.example" }] });
    await w.cron(); await w.approveAll(s.brand.id, camp.id);
    w.gmail.failSends = [{ status: 503, body: "Backend Error" }];
    await w.cron(); await minutesAgo(camp.id); await w.cron();
    expect(w.gmail.sends.filter((x) => x.to === "ola@downmail.example")).toHaveLength(1);

    w.gmail.answer("ola@downmail.example", "How long is the video?");
    await w.deliverPushes(); await w.cron(); await w.approveAll(s.brand.id, camp.id);
    w.gmail.failSends = Array.from({ length: 9 }, () => ({ status: 503, body: "Backend Error" }));
    for (let i = 0; i < 6; i += 1) { await w.cron(); await minutesAgo(camp.id); }
    w.gmail.failSends = [];
    const [back] = await w.waiting(camp.id);
    expect(back.approvedAt).toBeNull();
    expect((await w.workflow.readDraft(s.brand.id, back.id))?.problem).toBe("Gmail isn’t answering. Try again later.");
  });
  it("one Gmail refuses comes back to the review pile with the reason, and goes out when approved again", async () => {
    const s = await contacted(["zara"]), camp = await w.campaign(s.brand, { people: [{ handle: "pam_no", email: "pam@nomail.example" }] });
    await w.cron(); await w.approveAll(s.brand.id, camp.id);
    w.gmail.failSends = [{ status: 400, body: '{"error":{"message":"Invalid To header"}}' }];
    expect((await w.cron()).body?.firstTouch.failed).toBe(1);
    const [back] = await w.waiting(camp.id);
    expect((await w.workflow.readDraft(s.brand.id, back.id))?.problem).toBe("Gmail didn’t take this one. Try again.");
    await w.approveAll(s.brand.id, camp.id);
    expect((await w.cron()).body?.firstTouch.sent).toBe(1);
  });

  it("an expired sign-in is refreshed on the way", async () => {
    const brand = await w.brand("Fresh"), n = w.gmail.refreshes;
    await w.mailbox("old@fresh.example", [brand.id], { expiresAt: new Date(Date.now() - 1000) });
    const camp = await w.campaign(brand, { people: [{ handle: "pia_fresh", email: "pia@freshmail.example" }] });
    await w.cron(); await w.approveAll(brand.id, camp.id); await w.cron();
    expect(w.gmail.refreshes).toBeGreaterThan(n);
    expect(w.gmail.sends.some((s) => s.to === "pia@freshmail.example")).toBe(true);
  });
});
