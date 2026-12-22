import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { cleanupConversation, loadMailMods, lockMailTests, mailEnv, seedConversation, unlockMailTests } from "./mail-fixture";

mailEnv();

function envelope(emailAddress: string, historyId: string): string {
  const data = Buffer.from(JSON.stringify({ emailAddress, historyId })).toString("base64");
  return JSON.stringify({ message: { data } });
}

async function sendFirst(m: Awaited<ReturnType<typeof loadMailMods>>, campaignInfluencerId: string) {
  await m.queue.enqueueOutreach({ campaignInfluencerId, subject: "Hello", body: "Want to try this?", intent: "first_touch" });
  await m.queue.drainMailQueue();
  const [thread] = await m.db.db.select().from(m.db.schema.emailThreads).where(eq(m.db.schema.emailThreads.campaignInfluencerId, campaignInfluencerId));
  return thread!;
}

describe("local send-reply loop", () => {
  let m: Awaited<ReturnType<typeof loadMailMods>>;

  beforeAll(async () => {
    await lockMailTests();
    process.env.LOCAL_INFRA = "1";
    m = await loadMailMods();
  });

  afterAll(() => {
    delete process.env.LOCAL_INFRA;
    unlockMailTests();
  });

  it("saves one inbound reply and marks the creator replied", async () => {
    m.local.resetLocalMail();
    const tag = `local-${Date.now()}`;
    const row = await seedConversation(m, tag);
    try {
      const thread = await sendFirst(m, row.ci.id);
      const reply = m.local.appendLocalReply(thread.gmailThreadId!, "Yes, I am in.");
      const pushed = await m.inbound.acceptGmailPush({ body: envelope(reply.mailbox, reply.historyId), authorization: null, token: "test-push-secret" });
      expect(pushed.body.queued).toBe(true);
      await m.inbound.drainInboundJobs();
      const inbound = (await m.db.db.select().from(m.db.schema.emailMessages).where(eq(m.db.schema.emailMessages.threadId, thread.id))).filter((msg) => msg.direction === "inbound");
      expect(inbound).toHaveLength(1);
      const [ci] = await m.db.db.select().from(m.db.schema.campaignInfluencers).where(eq(m.db.schema.campaignInfluencers.id, row.ci.id));
      expect(ci.contactStatus).toBe("replied");

      await m.inbound.drainInboundJobs();
      const again = (await m.db.db.select().from(m.db.schema.emailMessages).where(eq(m.db.schema.emailMessages.threadId, thread.id))).filter((msg) => msg.direction === "inbound");
      expect(again).toHaveLength(1);
      expect(again[0]?.gmailMessageId).toBe(inbound[0]?.gmailMessageId);
    } finally {
      await cleanupConversation(m, { brandId: row.brand.id, boxId: row.box.id, personId: row.person.id });
    }
  });

  it("sends the designed letter with the text, first email and reply alike", async () => {
    m.local.resetLocalMail();
    const row = await seedConversation(m, `letter-${Date.now()}`);
    try {
      await sendFirst(m, row.ci.id);
      await m.queue.enqueueOutreach({ campaignInfluencerId: row.ci.id, subject: "Re: Hello", body: "Thanks, it ships Monday.", intent: "reply" });
      await m.queue.drainMailQueue();
      const sent = m.local.localOutbox().filter((x) => x.via === "gmail" && x.sent);
      expect(sent.map((x) => x.text.split("\n")[0])).toEqual(expect.arrayContaining(["Want to try this?", "Thanks, it ships Monday."]));
      for (const x of sent) expect(x.html).toContain("font-family");
      expect(sent.find((x) => x.text.startsWith("Want"))?.html).toContain("Stop hearing from us");
    } finally {
      await cleanupConversation(m, { brandId: row.brand.id, boxId: row.box.id, personId: row.person.id });
    }
  });

  it("stores every text from one notification", async () => {
    m.local.resetLocalMail();
    const tag = `texts-${Date.now()}`;
    const row = await seedConversation(m, tag);
    try {
      const thread = await sendFirst(m, row.ci.id);
      m.local.appendLocalReply(thread.gmailThreadId!, "First reply");
      const last = m.local.appendLocalReply(thread.gmailThreadId!, "Second reply");
      await m.inbound.acceptGmailPush({ body: envelope(last.mailbox, last.historyId), authorization: null, token: "test-push-secret" });
      await m.inbound.drainInboundJobs();
      const inbound = (await m.db.db.select().from(m.db.schema.emailMessages).where(eq(m.db.schema.emailMessages.threadId, thread.id))).filter((msg) => msg.direction === "inbound");
      expect(inbound.map((msg) => msg.bodyText).sort()).toEqual(["First reply", "Second reply"]);
    } finally {
      await cleanupConversation(m, { brandId: row.brand.id, boxId: row.box.id, personId: row.person.id });
    }
  });

  it("keeps a duplicate push from inserting the same inbound row", async () => {
    m.local.resetLocalMail();
    const tag = `dup-${Date.now()}`;
    const row = await seedConversation(m, tag);
    try {
      const thread = await sendFirst(m, row.ci.id);
      const reply = m.local.appendLocalReply(thread.gmailThreadId!, "One reply");
      await m.inbound.acceptGmailPush({ body: envelope(reply.mailbox, reply.historyId), authorization: null, token: "test-push-secret" });
      await m.inbound.acceptGmailPush({ body: envelope(reply.mailbox, reply.historyId), authorization: null, token: "test-push-secret" });
      const jobs = await m.db.db.select().from(m.db.schema.outreachInboundJobs).where(eq(m.db.schema.outreachInboundJobs.mailboxConnectionId, row.box.id));
      expect(jobs).toHaveLength(1);
      await m.inbound.drainInboundJobs();
      await m.inbound.drainInboundJobs();
      const inbound = (await m.db.db.select().from(m.db.schema.emailMessages).where(eq(m.db.schema.emailMessages.threadId, thread.id))).filter((msg) => msg.direction === "inbound");
      expect(inbound).toHaveLength(1);
    } finally {
      await cleanupConversation(m, { brandId: row.brand.id, boxId: row.box.id, personId: row.person.id });
    }
  });
});
