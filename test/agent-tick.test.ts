/**
 * A campaign tick must reach the Python agent. A login page or any other non-JSON
 * answer is a failed turn, not a finished one.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { mailEnv } from "./mail-fixture";

mailEnv();

describe("agent tick", () => {
  let db: typeof import("@/lib/db");
  let tick: typeof import("@/lib/creators/hermes-tick");
  let campaignId = "";
  let memberId = "";

  beforeAll(async () => {
    db = await import("@/lib/db");
    tick = await import("@/lib/creators/hermes-tick");
    const [member] = await db.db.insert(db.schema.members).values({
      email: `tick-${Date.now()}@kaviar.example`, name: "Tick", role: "owner", approvedAt: new Date(),
    }).returning();
    memberId = member.id;
    const [brand] = await db.db.insert(db.schema.brands).values({ slug: `tick-${Date.now()}`, name: "Tick", timezone: "UTC" }).returning();
    const [campaign] = await db.db.insert(db.schema.kayCampaigns).values({
      brandId: brand.id, name: "Tick campaign", stage: "live", createdBy: member.id,
    }).returning();
    campaignId = campaign.id;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.ASCENT_SERVICE_URL;
  });

  afterAll(async () => {
    if (campaignId) await db.db.delete(db.schema.kayCampaigns).where(eq(db.schema.kayCampaigns.id, campaignId));
    if (memberId) await db.db.delete(db.schema.members).where(eq(db.schema.members.id, memberId));
  });

  it("fails when the agent URL answers with a login page", async () => {
    process.env.ASCENT_SERVICE_URL = "https://agent.example";
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<html>Sign in</html>", {
      status: 200, headers: { "content-type": "text/html" },
    })));
    await expect(tick.runAgentTick(campaignId, "reply")).resolves.toMatchObject({ error: expect.stringMatching(/agent/i) });
  });

  it("fails when the agent URL redirects to login", async () => {
    process.env.ASCENT_SERVICE_URL = "https://agent.example";
    vi.stubGlobal("fetch", vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      expect(init?.redirect).toBe("manual");
      return new Response(null, { status: 307, headers: { location: "/login" } });
    }));
    await expect(tick.runAgentTick(campaignId, "reply")).resolves.toMatchObject({ error: expect.stringMatching(/agent tick failed/i) });
  });

  it("accepts a JSON reply from the agent", async () => {
    process.env.ASCENT_SERVICE_URL = "https://agent.example";
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ ok: true, reply: "Drafted the reply." })));
    await expect(tick.runAgentTick(campaignId, "reply")).resolves.toEqual({ ok: true, reply: "Drafted the reply." });
  });
});
