/**
 * First emails wait in the first-touch queue. A reply is drafted, approved, then waits in the reply queue.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { startWorld, type World } from "./world";

let w: World;
beforeAll(async () => { w = await startWorld("campqueues"); }, 120_000);
afterAll(async () => { await w?.stop(); });

async function jobs(campaignId: string) {
  return w.db.select().from(w.schema.outreachSendJobs).where(eq(w.schema.outreachSendJobs.campaignId, campaignId));
}

describe("first-touch queue and reply queue", () => {
  it("puts every launched first draft on the first-touch queue", async () => {
    const brand = await w.brand("Firstq");
    await w.mailbox("hello@firstq.example", [brand.id]);
    const camp = await w.campaign(brand, {
      live: false,
      people: [
        { handle: "ada", name: "Ada Holm", email: "ada@firstq.example" },
        { handle: "bea", name: "Bea Holm", email: "bea@firstq.example" },
      ],
    });
    const { prepareFirstTouches } = await import("@/lib/creators/launch-mail");
    expect(await prepareFirstTouches(camp.id)).toMatchObject({ drafted: 2 });
    expect(await w.kay.launchKayCampaign(brand.id, camp.id, w.member.id)).toEqual({ ok: true });

    const queued = await jobs(camp.id);
    expect(queued).toHaveLength(2);
    expect(queued.every((job) => job.kind === "first_touch" && job.status === "queued")).toBe(true);
    expect(w.gmail.sends.filter((s) => s.to.endsWith("@firstq.example"))).toHaveLength(0);

    const board = (await w.kay.getKayBoard(brand.id, camp.id))!;
    expect(board.queued).toBe(2);
    expect(board.replyQueued).toBe(0);
    expect(board.people.every((person) => person.queued && person.status === "Queued")).toBe(true);
  });

  it("writes a reply draft after they write, and approval puts it on the reply queue", async () => {
    const brand = await w.brand("Replyq");
    await w.mailbox("hello@replyq.example", [brand.id]);
    const camp = await w.campaign(brand, {
      people: [{ handle: "nia", name: "Nia Holm", email: "nia@replyq.example" }],
    });
    expect(w.gmail.sends.filter((s) => s.to === "nia@replyq.example")).toHaveLength(1);

    w.gmail.answer("nia@replyq.example", "Sounds great, count me in!");
    await w.deliverPushes();
    await w.cron();

    const drafts = await w.waiting(camp.id);
    expect(drafts).toHaveLength(1);
    expect(drafts[0]).toMatchObject({ intent: "reply", status: "pending_approval" });
    expect((await jobs(camp.id)).filter((job) => job.kind === "reply")).toHaveLength(0);
    expect(w.gmail.sends.filter((s) => s.to === "nia@replyq.example")).toHaveLength(1);

    const waiting = (await w.kay.getKayBoard(brand.id, camp.id))!;
    expect(waiting.queued).toBe(0);
    expect(waiting.replyQueued).toBe(0);
    expect(waiting.drafts).toHaveLength(1);
    expect(waiting.drafts[0]).toMatchObject({ intent: "reply", personId: camp.people.nia });
    expect(waiting.people[0]).toMatchObject({ drafted: true, action: "review_reply", replyQueued: false });
    expect(waiting.people[0]?.inbounds).toBeGreaterThanOrEqual(1);

    expect(await w.workflow.approveDraft(brand.id, w.member.id, drafts[0].id)).toEqual({ ok: true });
    const after = await jobs(camp.id);
    const replyJobs = after.filter((job) => job.kind === "reply");
    expect(replyJobs).toHaveLength(1);
    expect(replyJobs[0]?.status).toBe("queued");
    expect(after.filter((job) => job.kind === "first_touch" && job.status === "queued")).toHaveLength(0);
    expect(w.gmail.sends.filter((s) => s.to === "nia@replyq.example")).toHaveLength(1);

    const board = (await w.kay.getKayBoard(brand.id, camp.id))!;
    expect(board.queued).toBe(0);
    expect(board.replyQueued).toBe(1);
    expect(board.people[0]).toMatchObject({ replyQueued: true, status: "Queued" });

    await w.cron();
    expect(w.gmail.sends.filter((s) => s.to === "nia@replyq.example")).toHaveLength(2);
    expect((await w.kay.getKayBoard(brand.id, camp.id))!.replyQueued).toBe(0);
  });

  it("picks up a reply when the Gmail push never arrives", async () => {
    const brand = await w.brand("Nopush");
    await w.mailbox("hello@nopush.example", [brand.id]);
    const camp = await w.campaign(brand, {
      people: [{ handle: "lia", name: "Lia Holm", email: "lia@nopush.example" }],
    });
    expect(w.gmail.sends.filter((s) => s.to === "lia@nopush.example")).toHaveLength(1);

    w.gmail.answer("lia@nopush.example", "Yes, I can do this.");
    await w.cron();

    const drafts = await w.waiting(camp.id);
    expect(drafts).toHaveLength(1);
    expect(drafts[0]).toMatchObject({ intent: "reply", status: "pending_approval" });
    expect((await w.kay.getKayBoard(brand.id, camp.id))!.people[0]).toMatchObject({ drafted: true, action: "review_reply" });
  });

  it("saves a written reply as a draft, then queues it only after approval", async () => {
    const brand = await w.brand("Writeq");
    await w.mailbox("hello@writeq.example", [brand.id]);
    const camp = await w.campaign(brand, {
      people: [{ handle: "omo", name: "Omo Holm", email: "omo@writeq.example" }],
    });
    w.gmail.answer("omo@writeq.example", "Yes, I want in.");
    await w.deliverPushes();
    await w.cron();
    for (const draft of await w.waiting(camp.id)) {
      expect(await w.workflow.discardDraft(brand.id, w.member.id, draft.id)).toEqual({ ok: true });
    }

    const { queueCampaignReply } = await import("@/lib/mail/campaign");
    expect(await queueCampaignReply(brand.id, w.member.id, camp.people.omo, "Re: Hello", "Glad you are in.")).toEqual({ ok: true });

    const drafts = await w.waiting(camp.id);
    expect(drafts).toHaveLength(1);
    expect(drafts[0]).toMatchObject({ intent: "reply", status: "pending_approval", body: "Glad you are in." });
    expect((await jobs(camp.id)).filter((job) => job.kind === "reply" && job.status === "queued")).toHaveLength(0);
    expect(w.gmail.sends.filter((s) => s.to === "omo@writeq.example")).toHaveLength(1);

    expect(await w.workflow.approveDraft(brand.id, w.member.id, drafts[0].id)).toEqual({ ok: true });
    const [reply] = (await jobs(camp.id)).filter((job) => job.kind === "reply" && job.draftId === drafts[0].id);
    expect(reply?.status).toBe("queued");
    expect((await w.kay.getKayBoard(brand.id, camp.id))!.replyQueued).toBe(1);
    expect(w.gmail.sends.filter((s) => s.to === "omo@writeq.example")).toHaveLength(1);
  });

  it("refuses a written reply before the first email has gone out", async () => {
    const brand = await w.brand("Earlyq");
    await w.mailbox("hello@earlyq.example", [brand.id]);
    const camp = await w.campaign(brand, {
      live: false,
      people: [{ handle: "rue", name: "Rue Holm", email: "rue@earlyq.example" }],
    });
    const { queueCampaignReply } = await import("@/lib/mail/campaign");
    expect(await queueCampaignReply(brand.id, w.member.id, camp.people.rue, "Re: Hello", "Too soon.")).toEqual({ error: "The first email has not gone out yet." });
    expect(await w.waiting(camp.id)).toHaveLength(0);
  });

  it("sends queued first emails from the brand mailbox pool", async () => {
    const brand = await w.brand("Poolq");
    await w.mailbox("one@poolq.example", [brand.id]);
    await w.mailbox("two@poolq.example", [brand.id]);
    const camp = await w.campaign(brand, {
      live: false,
      people: [
        { handle: "abe1", name: "Abe Holm", email: "abe@poolq.example" },
        { handle: "bea1", name: "Bea Holm", email: "bea@poolq.example" },
      ],
    });
    const { prepareFirstTouches } = await import("@/lib/creators/launch-mail");
    await prepareFirstTouches(camp.id);
    expect(await w.kay.launchKayCampaign(brand.id, camp.id, w.member.id)).toEqual({ ok: true });
    await w.cron();
    const sent = w.gmail.sends.filter((s) => s.to === "abe@poolq.example" || s.to === "bea@poolq.example");
    expect(sent).toHaveLength(2);
    expect(new Set(sent.map((s) => s.from))).toEqual(new Set(["one@poolq.example", "two@poolq.example"]));
  });

  it("lets a test inbox leave on a new campaign even if that address was written today", async () => {
    const brand = await w.brand("Testq");
    await w.mailbox("one@testq.example", [brand.id]);
    await w.campaign(brand, {
      people: [{ handle: "sun1", name: "Sun", email: "sun+poolq@kaviarproject.com" }],
    });
    expect(w.gmail.sends.filter((s) => s.to === "sun+poolq@kaviarproject.com")).toHaveLength(1);
    const next = await w.campaign(brand, {
      people: [{ handle: "sun2", name: "Sun", email: "sun+poolq@kaviarproject.com" }],
    });
    expect(w.gmail.sends.filter((s) => s.to === "sun+poolq@kaviarproject.com")).toHaveLength(2);
    expect(next.id).toBeTruthy();
  });

  it("writes and sends a reply from the same mailbox that already wrote the creator", async () => {
    const brand = await w.brand("Sameq");
    const box = await w.mailbox("keep@sameq.example", [brand.id]);
    await w.mailbox("other@sameq.example", [brand.id]);
    const camp = await w.campaign(brand, {
      people: [{ handle: "nia2", name: "Nia Holm", email: "nia@sameq.example" }],
    });
    const firstFrom = w.gmail.sends.find((s) => s.to === "nia@sameq.example")?.from;
    expect(firstFrom).toBeTruthy();

    w.gmail.answer("nia@sameq.example", "Yes, I want in.");
    await w.deliverPushes();
    await w.cron();
    const [draft] = await w.waiting(camp.id);
    expect(draft?.intent).toBe("reply");
    const read = await w.workflow.readDraft(brand.id, draft.id);
    expect(read?.from).toBe(firstFrom);

    expect(await w.workflow.approveDraft(brand.id, w.member.id, draft.id)).toEqual({ ok: true });
    await w.cron();
    const reply = w.gmail.sends.filter((s) => s.to === "nia@sameq.example").at(-1);
    expect(reply?.from).toBe(firstFrom);
    const [thread] = await w.db.select().from(w.schema.emailThreads).where(eq(w.schema.emailThreads.campaignInfluencerId, camp.people.nia2));
    const [fromBox] = await w.db.select({ id: w.schema.emailConnections.id }).from(w.schema.emailConnections).where(eq(w.schema.emailConnections.email, firstFrom!));
    expect(thread?.emailConnectionId).toBe(fromBox?.id);
    expect(w.gmail.sends.filter((s) => s.to === "nia@sameq.example").every((s) => s.from === firstFrom)).toBe(true);
    expect(box.id).toBeTruthy();
  });

  it("does not put a first email on the reply queue, or a reply on the first-touch queue", async () => {
    const brand = await w.brand("Splitq");
    await w.mailbox("hello@splitq.example", [brand.id]);
    const camp = await w.campaign(brand, {
      live: false,
      people: [{ handle: "pia", name: "Pia Holm", email: "pia@splitq.example" }],
    });
    const { prepareFirstTouches } = await import("@/lib/creators/launch-mail");
    await prepareFirstTouches(camp.id);
    const [first] = await w.waiting(camp.id);
    expect(await w.workflow.approveDraft(brand.id, w.member.id, first.id)).toEqual({ ok: true });
    const [firstJob] = await w.db.select().from(w.schema.outreachSendJobs).where(and(
      eq(w.schema.outreachSendJobs.draftId, first.id),
    ));
    expect(firstJob?.kind).toBe("first_touch");
  });
});
