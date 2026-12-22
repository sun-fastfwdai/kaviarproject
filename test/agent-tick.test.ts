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

describe("waiting reply ticks", () => {
  let db: typeof import("@/lib/db");
  let tick: typeof import("@/lib/creators/hermes-tick");
  let campaignId = "";
  let personId = "";
  let memberId = "";
  let brandId = "";
  let influencerId = "";

  beforeAll(async () => {
    db = await import("@/lib/db");
    tick = await import("@/lib/creators/hermes-tick");
    const stamp = Date.now();
    const [member] = await db.db.insert(db.schema.members).values({
      email: `wait-${stamp}@kaviar.example`, name: "Wait", role: "owner", approvedAt: new Date(),
    }).returning();
    memberId = member.id;
    const [brand] = await db.db.insert(db.schema.brands).values({ slug: `wait-${stamp}`, name: "Wait", timezone: "UTC" }).returning();
    brandId = brand.id;
    const [campaign] = await db.db.insert(db.schema.kayCampaigns).values({
      brandId: brand.id, name: "Waiting reply", stage: "live", createdBy: member.id, agentOn: true,
    }).returning();
    campaignId = campaign.id;
    const [influencer] = await db.db.insert(db.schema.influencers).values({
      handle: `wait-${stamp}`, platform: "instagram", name: "Wait", email: `wait-${stamp}@creator.example`,
    }).returning();
    influencerId = influencer.id;
    const [person] = await db.db.insert(db.schema.campaignInfluencers).values({
      campaignId, influencerId, contactStatus: "replied",
    }).returning();
    personId = person.id;
    const [thread] = await db.db.insert(db.schema.emailThreads).values({ campaignInfluencerId: personId }).returning();
    await db.db.insert(db.schema.emailMessages).values([
      { threadId: thread.id, direction: "outbound", bodyText: "Hi", receivedAt: new Date(Date.now() - 60_000) },
      { threadId: thread.id, direction: "inbound", bodyText: "Hi i am interested", receivedAt: new Date() },
    ]);
  });

  afterAll(async () => {
    if (campaignId) await db.db.delete(db.schema.kayCampaigns).where(eq(db.schema.kayCampaigns.id, campaignId));
    if (influencerId) await db.db.delete(db.schema.influencers).where(eq(db.schema.influencers.id, influencerId));
    if (brandId) await db.db.delete(db.schema.brands).where(eq(db.schema.brands.id, brandId));
    if (memberId) await db.db.delete(db.schema.members).where(eq(db.schema.members.id, memberId));
  });

  it("queues a reply tick when a creator wrote last and no draft is waiting", async () => {
    await db.db.delete(db.schema.agentTicks).where(eq(db.schema.agentTicks.campaignId, campaignId));
    await expect(tick.enqueueWaitingReplyTicks()).resolves.toBeGreaterThan(0);
    const rows = await db.db.select().from(db.schema.agentTicks).where(eq(db.schema.agentTicks.campaignId, campaignId));
    expect(rows).toEqual([expect.objectContaining({ trigger: "reply", status: "queued" })]);
  });

  it("does not queue another tick when a reply draft is already waiting", async () => {
    await db.db.delete(db.schema.agentTicks).where(eq(db.schema.agentTicks.campaignId, campaignId));
    const [draft] = await db.db.insert(db.schema.outreachDrafts).values({
      campaignId, campaignInfluencerId: personId, intent: "reply", subject: "Re: Hi", body: "Thanks", status: "pending_approval",
    }).returning();
    await expect(tick.enqueueWaitingReplyTicks()).resolves.toBe(0);
    const rows = await db.db.select().from(db.schema.agentTicks).where(eq(db.schema.agentTicks.campaignId, campaignId));
    expect(rows).toHaveLength(0);
    await db.db.delete(db.schema.outreachDrafts).where(eq(db.schema.outreachDrafts.id, draft.id));
  });

  it("does not queue another tick when an approved reply is already waiting to send", async () => {
    await db.db.delete(db.schema.agentTicks).where(eq(db.schema.agentTicks.campaignId, campaignId));
    const [draft] = await db.db.insert(db.schema.outreachDrafts).values({
      campaignId, campaignInfluencerId: personId, intent: "reply", subject: "Re: Hi", body: "Thanks", status: "queued",
    }).returning();
    await expect(tick.enqueueWaitingReplyTicks()).resolves.toBe(0);
    const rows = await db.db.select().from(db.schema.agentTicks).where(eq(db.schema.agentTicks.campaignId, campaignId));
    expect(rows).toHaveLength(0);
    await db.db.delete(db.schema.outreachDrafts).where(eq(db.schema.outreachDrafts.id, draft.id));
  });
});
