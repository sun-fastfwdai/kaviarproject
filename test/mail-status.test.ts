import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { cleanupConversation, loadMailMods, lockMailTests, mailEnv, seedConversation, unlockMailTests } from "./mail-fixture";

mailEnv();

describe("mail status", () => {
  let m: Awaited<ReturnType<typeof loadMailMods>>;

  beforeAll(async () => {
    await lockMailTests();
    m = await loadMailMods();
  });

  afterAll(async () => {
    delete process.env.GMAIL_PUBSUB_TOPIC;
    unlockMailTests();
  });

  it("treats a mail run stuck in running as a dead cron", async () => {
    const [run] = await m.db.db.insert(m.db.schema.mailRuns).values({
      kind: "mail", trigger: "cron", status: "running", startedAt: new Date(Date.now() - 10 * 60_000),
    }).returning();
    try {
      const status = await m.status.mailStatus();
      const cron = status.system.find((c) => c.key === "cron");
      expect(cron?.tone).toBe("bad");
      expect(cron?.value).toBe("stuck");
    } finally {
      await m.db.db.delete(m.db.schema.mailRuns).where(eq(m.db.schema.mailRuns.id, run.id));
    }
  });

  it("warns when watch is on, mail went out, and no push arrived", async () => {
    process.env.GMAIL_PUBSUB_TOPIC = "projects/test/topics/gmail";
    delete process.env.LOCAL_INFRA;
    const now = new Date();
    const { stalePushWarning } = await import("@/lib/mail/inbound");
    expect(stalePushWarning({
      status: "connected",
      scope: "https://www.googleapis.com/auth/gmail.readonly",
      gmailWatchExpiresAt: new Date(now.getTime() + 60_000),
      lastPushAt: null,
      lastOutboundAt: new Date(now.getTime() - 10 * 60_000),
    }, now)).toBe(true);
    delete process.env.GMAIL_PUBSUB_TOPIC;
  });

  it("flags a send-only mailbox and a pin mismatch", async () => {
    const tag = `status-${Date.now()}`;
    const row = await seedConversation(m, tag, { scope: "https://www.googleapis.com/auth/gmail.send" });
    const [other] = await m.db.db.insert(m.db.schema.emailConnections).values({
      email: `other-${tag}@local.test`, accessToken: "local", scope: "https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/gmail.readonly", status: "connected",
    }).returning();
    try {
      await m.db.db.insert(m.db.schema.emailThreads).values({
        campaignInfluencerId: row.ci.id, gmailThreadId: `thread-${tag}`, emailConnectionId: row.box.id,
      });
      await m.db.db.insert(m.db.schema.creatorOutreachMailboxes).values({
        brandId: row.brand.id, creatorEmail: row.person.email!, influencerId: row.person.id, emailConnectionId: other.id,
      });
      const status = await m.status.mailStatus();
      expect(status.stuck.find((s) => s.key === "send_only")?.count).toBeGreaterThan(0);
      expect(status.stuck.find((s) => s.key === "pin")?.count).toBeGreaterThan(0);
      expect(status.mailboxes.some((b) => b.id === row.box.id && !b.canRead)).toBe(true);
    } finally {
      await m.db.db.delete(m.db.schema.emailConnections).where(eq(m.db.schema.emailConnections.id, other.id));
      await cleanupConversation(m, { brandId: row.brand.id, boxId: row.box.id, personId: row.person.id });
    }
  });
});
