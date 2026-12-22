import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { lockMailTests, mailEnv, unlockMailTests } from "./mail-fixture";

mailEnv();

describe("mail pool", () => {
  beforeAll(async () => {
    await lockMailTests();
  });

  afterAll(() => {
    unlockMailTests();
  });

  it("leaves revoked addresses out of the pool", async () => {
    const { db, schema } = await import("@/lib/db");
    const { listPool } = await import("@/lib/mail/data");
    const tag = `pool-${Date.now()}`;
    const [live] = await db.insert(schema.emailConnections).values({
      email: `live-${tag}@local.test`, accessToken: "local", refreshToken: "local", status: "connected",
    }).returning();
    const [gone] = await db.insert(schema.emailConnections).values({
      email: `gone-${tag}@local.test`, accessToken: "local", refreshToken: "local", status: "revoked",
    }).returning();
    try {
      const pool = await listPool();
      expect(pool.map((b) => b.email)).toContain(live.email);
      expect(pool.map((b) => b.email)).not.toContain(gone.email);
      expect(pool.every((b) => b.status !== "revoked")).toBe(true);
      const { mailStatus } = await import("@/lib/mail/status");
      const status = await mailStatus();
      expect(status.mailboxes.map((b) => b.email)).toContain(live.email);
      expect(status.mailboxes.map((b) => b.email)).not.toContain(gone.email);
    } finally {
      await db.delete(schema.emailConnections).where(eq(schema.emailConnections.id, live.id));
      await db.delete(schema.emailConnections).where(eq(schema.emailConnections.id, gone.id));
    }
  });

  it("counts a connected address assigned to the brand", async () => {
    const { db, schema } = await import("@/lib/db");
    const { listMailBrands } = await import("@/lib/mail/data");
    const tag = `count-${Date.now()}`;
    const [brand] = await db.insert(schema.brands).values({ slug: `mail-${tag}`, name: `Mail ${tag}`, timezone: "UTC" }).returning();
    const [box] = await db.insert(schema.emailConnections).values({
      email: `box-${tag}@local.test`, accessToken: "local", refreshToken: "local", status: "connected",
    }).returning();
    await db.insert(schema.brandOutreachMailboxes).values({ brandId: brand.id, emailConnectionId: box.id });
    try {
      const row = (await listMailBrands()).find((b) => b.id === brand.id);
      expect(row?.connected).toBe(1);
    } finally {
      await db.delete(schema.brands).where(eq(schema.brands.id, brand.id));
      await db.delete(schema.emailConnections).where(eq(schema.emailConnections.id, box.id));
    }
  });
});
