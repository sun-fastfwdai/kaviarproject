/**
 * The campaign board is the assigned roster. A brief invite is not a campaign send, and a mailbox that cannot send
 * must not leave the other assigned creator waiting.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { startWorld, type World } from "./world";

let w: World;
beforeAll(async () => { w = await startWorld("campboard"); }, 120_000);
afterAll(async () => { await w?.stop(); });

async function briefSomeone(brandId: string, briefId: string, v: { name: string; email: string; handle: string }) {
  const [creator] = await w.db.insert(w.schema.creators).values({
    email: v.email, name: v.name, handles: [{ platform: "tiktok", handle: v.handle, followers: 1000 }],
  }).returning();
  await w.db.insert(w.schema.creatorSends).values({ briefId, creatorId: creator.id, status: "sent" });
  return creator;
}

describe("campaign board roster", () => {
  it("keeps the board to the creators assigned to the campaign", async () => {
    const brand = await w.brand("Roster");
    await w.mailbox("hello@roster.example", [brand.id]);
    const camp = await w.campaign(brand, {
      live: false,
      people: [
        { handle: "ada", name: "Ada Holm", email: "ada@roster.example" },
        { handle: "bea", name: "Bea Holm", email: "bea@roster.example" },
      ],
    });
    await briefSomeone(brand.id, camp.briefId, { name: "Cyd Holm", email: "cyd@roster.example", handle: "cyd" });
    await briefSomeone(brand.id, camp.briefId, { name: "Ada Holm", email: "ada@roster.example", handle: "ada" });

    const board = (await w.kay.getKayBoard(brand.id, camp.id))!;
    expect(board.people.map((p) => p.handle).sort()).toEqual(["@ada", "@bea"]);
    expect(board.people).toHaveLength(2);
  });

  it("does not count a brief invite as a campaign email that went out", async () => {
    const brand = await w.brand("Invite");
    await w.mailbox("hello@invite.example", [brand.id]);
    const camp = await w.campaign(brand, {
      live: false,
      people: [{ handle: "dee", name: "Dee Holm", email: "dee@invite.example" }],
    });
    await briefSomeone(brand.id, camp.briefId, { name: "Dee Holm", email: "dee@invite.example", handle: "dee" });

    expect(await w.column(brand.id, camp.id, camp.people.dee)).toMatchObject({ funnel: "not_contacted" });
  });

  it("keeps a first draft on the board so it can be approved before it is queued", async () => {
    const brand = await w.brand("Drafted");
    await w.mailbox("hello@drafted.example", [brand.id]);
    const camp = await w.campaign(brand, {
      live: false,
      people: [{ handle: "kim", name: "Kim Holm", email: "kim@drafted.example" }],
    });
    const { prepareFirstTouches } = await import("@/lib/creators/launch-mail");
    await prepareFirstTouches(camp.id);

    const board = (await w.kay.getKayBoard(brand.id, camp.id))!;
    expect(board.drafts).toHaveLength(1);
    expect(board.drafts[0]).toMatchObject({ intent: "first_touch", personId: camp.people.kim });
    expect(board.people[0]).toMatchObject({ drafted: true, funnel: "not_contacted", action: "send_outreach", queued: false });
    expect(board.queued).toBe(0);
  });

  it("counts an approved first email as queued until it leaves", async () => {
    const brand = await w.brand("Queued");
    await w.mailbox("hello@queued.example", [brand.id]);
    const camp = await w.campaign(brand, {
      live: false,
      people: [{ handle: "jan", name: "Jan Holm", email: "jan@queued.example" }],
    });
    const { prepareFirstTouches } = await import("@/lib/creators/launch-mail");
    await prepareFirstTouches(camp.id);
    const [draft] = await w.waiting(camp.id);
    expect(await w.workflow.approveDraft(brand.id, w.member.id, draft.id)).toEqual({ ok: true });

    const board = (await w.kay.getKayBoard(brand.id, camp.id))!;
    expect(board.queued).toBe(1);
    expect(board.drafts).toHaveLength(0);
    expect(board.people[0]).toMatchObject({ queued: true, funnel: "not_contacted", status: "Queued" });
    expect(w.gmail.sends.filter((s) => s.to === "jan@queued.example")).toHaveLength(0);
  });

  it("counts a creator as sent only after the campaign email left", async () => {
    const brand = await w.brand("Left");
    await w.mailbox("hello@left.example", [brand.id]);
    const camp = await w.campaign(brand, {
      people: [{ handle: "eve", name: "Eve Holm", email: "eve@left.example" }],
    });
    expect(w.gmail.sends.filter((s) => s.to === "eve@left.example")).toHaveLength(1);
    expect(await w.column(brand.id, camp.id, camp.people.eve)).toMatchObject({ funnel: "awaiting_reply" });
  });
});

describe("a mailbox that cannot send", () => {
  it("uses the other connected address when Gmail says mail is not enabled", async () => {
    const brand = await w.brand("Fallback");
    const blocked = await w.mailbox("blocked@fallback.example", [brand.id]);
    await w.mailbox("open@fallback.example", [brand.id]);
    w.gmail.disabled.add("blocked@fallback.example");
    const camp = await w.campaign(brand, {
      people: [
        { handle: "fay", name: "Fay Holm", email: "fay@fallback.example" },
        { handle: "gus", name: "Gus Holm", email: "gus@fallback.example" },
      ],
    });

    expect(w.gmail.sends.filter((s) => s.to === "fay@fallback.example" || s.to === "gus@fallback.example").map((s) => s.from)).toEqual([
      "open@fallback.example",
      "open@fallback.example",
    ]);
    expect(await w.column(brand.id, camp.id, camp.people.fay)).toMatchObject({ funnel: "awaiting_reply" });
    expect(await w.column(brand.id, camp.id, camp.people.gus)).toMatchObject({ funnel: "awaiting_reply" });
    const [row] = await w.db.select({ status: w.schema.emailConnections.status }).from(w.schema.emailConnections).where(eq(w.schema.emailConnections.id, blocked.id));
    expect(row?.status).toBe("error");
  });

  it("still sends a first email when that creator was pinned to the mailbox that cannot send", async () => {
    const brand = await w.brand("Pinned");
    const blocked = await w.mailbox("blocked@pinned.example", [brand.id]);
    await w.mailbox("open@pinned.example", [brand.id]);
    w.gmail.disabled.add("blocked@pinned.example");
    const camp = await w.campaign(brand, {
      live: false,
      people: [
        { handle: "hal", name: "Hal Holm", email: "hal@pinned.example" },
        { handle: "ivy", name: "Ivy Holm", email: "ivy@pinned.example" },
      ],
    });
    const [ivy] = await w.db.select({ id: w.schema.influencers.id }).from(w.schema.influencers).where(eq(w.schema.influencers.email, "ivy@pinned.example"));
    await w.db.insert(w.schema.creatorOutreachMailboxes).values({
      brandId: brand.id, creatorEmail: "ivy@pinned.example", influencerId: ivy.id, emailConnectionId: blocked.id,
    });
    const { prepareFirstTouches } = await import("@/lib/creators/launch-mail");
    await prepareFirstTouches(camp.id);
    expect(await w.kay.launchKayCampaign(brand.id, camp.id, w.member.id)).toEqual({ ok: true });
    await w.cron();
    expect(w.gmail.sends.filter((s) => s.to === "hal@pinned.example" || s.to === "ivy@pinned.example").every((s) => s.from === "open@pinned.example")).toBe(true);
    expect(w.gmail.sends.filter((s) => s.to === "ivy@pinned.example")).toHaveLength(1);
  });
});
