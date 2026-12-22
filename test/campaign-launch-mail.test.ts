/**
 * A campaign shows its first emails before launch. Launch is the yes that starts those emails.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { startWorld, type World } from "./world";

let w: World;
beforeAll(async () => { w = await startWorld("launchmail"); }, 120_000);
afterAll(async () => { await w?.stop(); });

describe("first emails around launch", () => {
  it("writes the first draft before launch, and launch queues it without sending", async () => {
    const brand = await w.brand("Launchmail");
    await w.mailbox("hello@launchmail.example", [brand.id]);
    const camp = await w.campaign(brand, { live: false, people: [{ handle: "nia", name: "Nia Holm", email: "nia@launchmail.example" }] });
    const { prepareFirstTouches } = await import("@/lib/creators/launch-mail");

    expect(await w.waiting(camp.id)).toHaveLength(0);
    expect(await prepareFirstTouches(camp.id)).toMatchObject({ drafted: 1 });
    const drafts = await w.waiting(camp.id);
    expect(drafts).toHaveLength(1);
    expect(drafts[0]).toMatchObject({ intent: "first_touch", status: "pending_approval" });
    expect(w.gmail.sends.filter((s) => s.to === "nia@launchmail.example")).toHaveLength(0);

    const launched = await w.kay.launchKayCampaign(brand.id, camp.id, w.member.id);
    expect(launched).toEqual({ ok: true });
    expect(w.gmail.sends.filter((s) => s.to === "nia@launchmail.example")).toHaveLength(0);
    expect(await w.waiting(camp.id)).toHaveLength(0);
    const board = (await w.kay.getKayBoard(brand.id, camp.id))!;
    expect(board.queued).toBe(1);
    expect(board.people[0]).toMatchObject({ queued: true, funnel: "not_contacted", status: "Queued" });
    const [row] = await w.db.select({ stage: w.schema.kayCampaigns.stage }).from(w.schema.kayCampaigns).where(eq(w.schema.kayCampaigns.id, camp.id));
    expect(row?.stage).toBe("live");

    await w.cron();
    expect(w.gmail.sends.filter((s) => s.to === "nia@launchmail.example")).toHaveLength(1);
    expect((await w.kay.getKayBoard(brand.id, camp.id))!.queued).toBe(0);
  });

  it("does not launch until a first draft is ready", async () => {
    const brand = await w.brand("Nodraft");
    await w.mailbox("hello@nodraft.example", [brand.id]);
    const camp = await w.campaign(brand, { live: false, people: [{ handle: "omo", email: "omo@nodraft.example" }] });
    expect(await w.kay.launchKayCampaign(brand.id, camp.id, w.member.id)).toEqual({ error: "Write the first email and read it before this opens." });
    expect(w.gmail.sends.filter((s) => s.to === "omo@nodraft.example")).toHaveLength(0);
  });

  it("does not send a first email while the campaign is still a draft", async () => {
    const brand = await w.brand("Hold");
    await w.mailbox("hello@hold.example", [brand.id]);
    const camp = await w.campaign(brand, { live: false, people: [{ handle: "pia", email: "pia@hold.example" }] });
    const { prepareFirstTouches } = await import("@/lib/creators/launch-mail");
    await prepareFirstTouches(camp.id);
    const [draft] = await w.waiting(camp.id);
    expect(await w.workflow.approveDraft(brand.id, w.member.id, draft.id)).toEqual({ ok: true });
    await w.cron();
    expect(w.gmail.sends.filter((s) => s.to === "pia@hold.example")).toHaveLength(0);
  });
});
