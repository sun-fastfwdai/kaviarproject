import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { cleanupConversation, loadMailMods, mailEnv, seedConversation } from "./mail-fixture";

mailEnv();

describe("mail events", () => {
  let m: Awaited<ReturnType<typeof loadMailMods>>;

  beforeAll(async () => {
    process.env.LOCAL_MAIL_DIR = mkdtempSync(join(tmpdir(), "kaviar-mail-"));
    m = await loadMailMods();
  });

  afterAll(() => {
    vi.unstubAllGlobals();
  });

  it("records a rejected push and stores no inbound job", async () => {
    const before = await m.db.db.select({ id: m.db.schema.outreachInboundJobs.id }).from(m.db.schema.outreachInboundJobs);
    const result = await m.inbound.acceptGmailPush({ body: "{}", authorization: null, token: "wrong" });
    expect(result.status).toBe(401);
    const after = await m.db.db.select({ id: m.db.schema.outreachInboundJobs.id }).from(m.db.schema.outreachInboundJobs);
    expect(after.length).toBe(before.length);
    const events = await m.db.db.select().from(m.db.schema.mailEvents).where(eq(m.db.schema.mailEvents.step, "push.rejected"));
    expect(events.some((e) => e.detail === "Invalid push signature")).toBe(true);
  });

  it("records send, push, and inbound on the same mailbox for a local reply loop", async () => {
    process.env.LOCAL_INFRA = "1";
    m.local.resetLocalMail();
    const tag = `loop-${Date.now()}`;
    const row = await seedConversation(m, tag);
    try {
      const queued = await m.queue.enqueueOutreach({
        campaignInfluencerId: row.ci.id, subject: "Hello", body: "Want to try this?", intent: "first_touch",
      });
      expect("jobId" in queued).toBe(true);
      await m.queue.drainMailQueue();
      const [thread] = await m.db.db.select().from(m.db.schema.emailThreads).where(eq(m.db.schema.emailThreads.campaignInfluencerId, row.ci.id));
      expect(thread?.gmailThreadId).toBeTruthy();
      const reply = m.local.appendLocalReply(thread!.gmailThreadId!, "Yes, I am in.");
      expect(reply.mailbox).toBe(row.box.email);
      const note = Buffer.from(JSON.stringify({ emailAddress: reply.mailbox, historyId: reply.historyId })).toString("base64");
      const pushed = await m.inbound.acceptGmailPush({
        body: JSON.stringify({ message: { data: note } }), authorization: null, token: "test-push-secret",
      });
      expect(pushed.body.queued).toBe(true);
      await m.inbound.drainInboundJobs();
      const messages = await m.db.db.select().from(m.db.schema.emailMessages).where(eq(m.db.schema.emailMessages.threadId, thread!.id));
      expect(messages.some((msg) => msg.direction === "inbound")).toBe(true);
      const [ci] = await m.db.db.select().from(m.db.schema.campaignInfluencers).where(eq(m.db.schema.campaignInfluencers.id, row.ci.id));
      expect(ci.contactStatus).toBe("replied");
      const events = await m.db.db.select().from(m.db.schema.mailEvents).where(eq(m.db.schema.mailEvents.mailboxId, row.box.id));
      expect(events.some((e) => e.step === "send.ok" && e.mailboxId === row.box.id)).toBe(true);
      expect(events.some((e) => e.step === "push.queued" && e.mailboxId === row.box.id)).toBe(true);
      expect(events.some((e) => e.step === "inbound.saved" && e.mailboxId === row.box.id)).toBe(true);
    } finally {
      await cleanupConversation(m, { brandId: row.brand.id, boxId: row.box.id, personId: row.person.id });
      delete process.env.LOCAL_INFRA;
    }
  });

  it("records a failed token refresh", async () => {
    delete process.env.LOCAL_INFRA;
    process.env.GOOGLE_CLIENT_ID = "client";
    process.env.GOOGLE_CLIENT_SECRET = "secret";
    const tag = `token-${Date.now()}`;
    const row = await seedConversation(m, tag);
    const sealed = m.crypto.encrypt("refresh-token");
    await m.db.db.update(m.db.schema.emailConnections).set({
      accessToken: m.crypto.encrypt("old-access"),
      refreshToken: sealed,
      expiresAt: new Date(Date.now() - 60_000),
    }).where(eq(m.db.schema.emailConnections.id, row.box.id));
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "invalid_grant", error_description: "Token has been expired or revoked." }), { status: 400 })));
    try {
      await expect(m.tokens.gmailAccess(row.box.id)).rejects.toThrow(/refresh failed/i);
      const events = await m.db.db.select().from(m.db.schema.mailEvents).where(eq(m.db.schema.mailEvents.mailboxId, row.box.id));
      expect(events.some((e) => e.step === "token.refresh.failed")).toBe(true);
    } finally {
      vi.unstubAllGlobals();
      await cleanupConversation(m, { brandId: row.brand.id, boxId: row.box.id, personId: row.person.id });
    }
  });
});
