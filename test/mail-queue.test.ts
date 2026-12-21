import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { cleanupConversation, loadMailMods, lockMailTests, mailEnv, seedConversation, unlockMailTests } from "./mail-fixture";

mailEnv();

describe("mail queue", () => {
  let m: Awaited<ReturnType<typeof loadMailMods>>;

  beforeAll(async () => {
    await lockMailTests();
    process.env.LOCAL_INFRA = "1";
    m = await loadMailMods();
  });

  afterAll(() => {
    delete process.env.LOCAL_INFRA;
    delete process.env.OUTREACH_TEST_RECIPIENTS_ONLY;
    unlockMailTests();
  });

  it("keeps a pinned creator on the same mailbox", async () => {
    m.local.resetLocalMail();
    const tag = `pin-${Date.now()}`;
    const row = await seedConversation(m, tag);
    const [other] = await m.db.db.insert(m.db.schema.emailConnections).values({
      email: `other-${tag}@local.test`, accessToken: "local", refreshToken: "local", status: "connected",
      scope: "https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/gmail.readonly",
    }).returning();
    await m.db.db.insert(m.db.schema.brandOutreachMailboxes).values({ brandId: row.brand.id, emailConnectionId: other.id });
    try {
      await m.queue.enqueueOutreach({ campaignInfluencerId: row.ci.id, subject: "Hello", body: "First note", intent: "first_touch" });
      await m.queue.drainMailQueue();
      const [pin] = await m.db.db.select().from(m.db.schema.creatorOutreachMailboxes).where(eq(m.db.schema.creatorOutreachMailboxes.brandId, row.brand.id));
      expect(pin?.emailConnectionId).toBe(row.box.id);
      await m.queue.enqueueOutreach({ campaignInfluencerId: row.ci.id, subject: "Hello", body: "Following up", intent: "reply" });
      await m.queue.drainMailQueue();
      const [thread] = await m.db.db.select().from(m.db.schema.emailThreads).where(eq(m.db.schema.emailThreads.campaignInfluencerId, row.ci.id));
      const outbound = await m.db.db.select().from(m.db.schema.emailMessages).where(eq(m.db.schema.emailMessages.threadId, thread!.id));
      expect(outbound.filter((msg) => msg.direction === "outbound").every((msg) => msg.emailConnectionId === row.box.id)).toBe(true);
      expect(thread?.emailConnectionId).toBe(row.box.id);
    } finally {
      await cleanupConversation(m, { brandId: row.brand.id, boxId: row.box.id, personId: row.person.id });
      await m.db.db.delete(m.db.schema.emailConnections).where(eq(m.db.schema.emailConnections.id, other.id));
    }
  });

  it("joins a reply onto the thread with Re: and the prior RFC ids", async () => {
    m.local.resetLocalMail();
    const tag = `join-${Date.now()}`;
    const row = await seedConversation(m, tag);
    try {
      await m.queue.enqueueOutreach({ campaignInfluencerId: row.ci.id, subject: "Collab", body: "Want to try this?", intent: "first_touch" });
      await m.queue.drainMailQueue();
      const [thread] = await m.db.db.select().from(m.db.schema.emailThreads).where(eq(m.db.schema.emailThreads.campaignInfluencerId, row.ci.id));
      const [first] = await m.db.db.select().from(m.db.schema.emailMessages).where(eq(m.db.schema.emailMessages.threadId, thread!.id));
      await m.queue.enqueueOutreach({ campaignInfluencerId: row.ci.id, subject: "Collab", body: "Checking in", intent: "reply" });
      await m.queue.drainMailQueue();
      const messages = await m.db.db.select().from(m.db.schema.emailMessages).where(eq(m.db.schema.emailMessages.threadId, thread!.id));
      const reply = messages.find((msg) => msg.intent === "reply");
      expect(reply?.subject).toBe("Re: Collab");
      expect(reply?.rfcMessageId).toBeTruthy();
      const local = await m.local.localFetchThread("local", thread!.gmailThreadId!);
      expect(local).toHaveLength(2);
      expect(local[1]?.threadId).toBe(thread!.gmailThreadId);
      expect(local[0]?.rfcMessageId).toBe(first?.rfcMessageId);
    } finally {
      await cleanupConversation(m, { brandId: row.brand.id, boxId: row.box.id, personId: row.person.id });
    }
  });

  it("refuses a first touch that includes the signup form", async () => {
    const tag = `form-${Date.now()}`;
    const row = await seedConversation(m, tag);
    try {
      const queued = await m.queue.enqueueOutreach({
        campaignInfluencerId: row.ci.id, subject: "Hello", body: "Please sign https://kaviarproject.com/f/c/abc", intent: "first_touch",
      });
      expect(queued).toEqual({ error: "The first email cannot include the signup form." });
    } finally {
      await cleanupConversation(m, { brandId: row.brand.id, boxId: row.box.id, personId: row.person.id });
    }
  });

  it("refuses a stranger address when the test guard is on", async () => {
    process.env.OUTREACH_TEST_RECIPIENTS_ONLY = "1";
    m.local.resetLocalMail();
    const tag = `guard-${Date.now()}`;
    const row = await seedConversation(m, tag, { email: `box-${tag}@local.test` });
    await m.db.db.update(m.db.schema.influencers).set({ email: "creator@example.com" }).where(eq(m.db.schema.influencers.id, row.person.id));
    try {
      await m.queue.enqueueOutreach({ campaignInfluencerId: row.ci.id, subject: "Hello", body: "Want to try this?", intent: "first_touch" });
      const report = await m.queue.drainMailQueue();
      expect(report.firstTouch.failed).toBe(1);
      const [job] = await m.db.db.select().from(m.db.schema.outreachSendJobs).where(eq(m.db.schema.outreachSendJobs.campaignId, row.campaign.id));
      expect(job?.status).toBe("failed");
      expect(job?.lastError).toMatch(/refuses real creator/);
    } finally {
      delete process.env.OUTREACH_TEST_RECIPIENTS_ONLY;
      await cleanupConversation(m, { brandId: row.brand.id, boxId: row.box.id, personId: row.person.id });
    }
  });
});
