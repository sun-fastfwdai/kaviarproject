import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { loadMailMods, lockMailTests, mailEnv, unlockMailTests } from "./mail-fixture";

mailEnv();

function envelope(emailAddress: string, historyId: string): string {
  const data = Buffer.from(JSON.stringify({ emailAddress, historyId })).toString("base64");
  return JSON.stringify({ message: { data } });
}

describe("gmail push", () => {
  let m: Awaited<ReturnType<typeof loadMailMods>>;
  let boxId = "";
  const email = `push-${Date.now()}@local.test`;

  beforeAll(async () => {
    await lockMailTests();
    m = await loadMailMods();
    const [box] = await m.db.db.insert(m.db.schema.emailConnections).values({
      email, accessToken: "local", refreshToken: "local", status: "connected",
      scope: "https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/gmail.readonly",
    }).returning();
    boxId = box.id;
  });

  afterAll(async () => {
    if (!boxId) return;
    await m.db.db.delete(m.db.schema.outreachInboundJobs).where(eq(m.db.schema.outreachInboundJobs.mailboxConnectionId, boxId));
    await m.db.db.delete(m.db.schema.emailConnections).where(eq(m.db.schema.emailConnections.id, boxId));
    unlockMailTests();
  });

  it("rejects a bad secret with 401", async () => {
    const result = await m.inbound.acceptGmailPush({ body: envelope(email, "11"), authorization: null, token: "wrong" });
    expect(result.status).toBe(401);
    const jobs = await m.db.db.select().from(m.db.schema.outreachInboundJobs).where(eq(m.db.schema.outreachInboundJobs.mailboxConnectionId, boxId));
    expect(jobs).toHaveLength(0);
  });

  it("inserts one job for a valid envelope", async () => {
    const result = await m.inbound.acceptGmailPush({
      body: envelope(email, "22"), authorization: null, token: "test-push-secret",
    });
    expect(result).toEqual({ status: 200, body: { queued: true } });
    const jobs = await m.db.db.select().from(m.db.schema.outreachInboundJobs).where(and(
      eq(m.db.schema.outreachInboundJobs.mailboxConnectionId, boxId),
      eq(m.db.schema.outreachInboundJobs.historyId, "22"),
    ));
    expect(jobs).toHaveLength(1);
  });

  it("keeps the same history id as one job", async () => {
    const again = await m.inbound.acceptGmailPush({
      body: envelope(email, "22"), authorization: "Bearer test-push-secret", token: null,
    });
    expect(again.status).toBe(200);
    const jobs = await m.db.db.select().from(m.db.schema.outreachInboundJobs).where(and(
      eq(m.db.schema.outreachInboundJobs.mailboxConnectionId, boxId),
      eq(m.db.schema.outreachInboundJobs.historyId, "22"),
    ));
    expect(jobs).toHaveLength(1);
  });
});
