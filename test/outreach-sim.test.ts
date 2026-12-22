/** Layer 3's script, proved without real mail: the same code `npm run outreach:sim` runs, between two fake Gmail mailboxes. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { startWorld, type World } from "./world";

let w: World, sim: typeof import("@/lib/creators/sim");
beforeAll(async () => { w = await startWorld("sim"); sim = await import("@/lib/creators/sim"); }, 120_000);
afterAll(async () => { await w?.stop(); });
const who = { from: "brand@ours.example", to: "creator@ours.example", as: "team@kaviar.example" };

describe("outreach:sim", () => {
  it("says what is missing before it does anything", async () => {
    expect(await sim.simProblems({ ...who, as: "nobody@else.example" })).toEqual(["brand@ours.example is not connected. Connect it under Mail.", "creator@ours.example is not connected. Connect it under Mail.", "nobody@else.example is not on the team. The run needs a person who approves its emails."]);
    await expect(sim.runSim(who)).rejects.toThrow("is not connected");
    await w.mailbox(who.from, []);
    await w.mailbox(who.to, [], { scope: "https://www.googleapis.com/auth/gmail.send" });
    expect(await sim.simProblems(who)).toEqual(["creator@ours.example can't read mail. Connect it again and allow reading."]);
    const { GMAIL_SCOPE } = await import("@/lib/mail/gmail");
    await w.db.update(w.schema.emailConnections).set({ scope: GMAIL_SCOPE });
    expect(await sim.simProblems(who)).toEqual([]);
    expect(w.gmail.sends).toHaveLength(0);
  });
  it("in test-recipient mode, only owned inboxes may play the creator", async () => {
    process.env.OUTREACH_TEST_RECIPIENTS_ONLY = "1";
    try {
      expect(await sim.simProblems(who)).toEqual(["creator@ours.example is not an owned test inbox — use sun@kaviarproject.com or jlee@kaviarproject.com"]);
      expect(await sim.simProblems({ from: "sun@kaviarproject.com", to: "jlee@kaviarproject.com", as: who.as })).toEqual([
        "sun@kaviarproject.com is not connected. Connect it under Mail.",
        "jlee@kaviarproject.com is not connected. Connect it under Mail.",
      ]);
    } finally {
      delete process.env.OUTREACH_TEST_RECIPIENTS_ONLY;
    }
  });
  it("runs all four conversations on a campaign of its own, twice", { timeout: 30_000 }, async () => {
    const other = await w.brand("Real brand");
    await w.mailbox("real@brand.example", [other.id]);
    const real = await w.campaign(other, { live: false, people: [{ handle: "real_one", email: "real@creator.example" }] });
    const { prepareFirstTouches } = await import("@/lib/creators/launch-mail");
    await prepareFirstTouches(real.id);
    await w.approveAll(other.id, real.id); // approved mail of a real brand, waiting for its own run

    const one = await sim.runSim({ ...who, wait: 50, every: 10 }), bad = one.lines.filter((l) => !l.ok);
    expect(bad).toEqual([]);
    expect(one.lines.length).toBeGreaterThan(25);
    expect(w.gmail.sends.some((s) => s.to === "real@creator.example")).toBe(false); // never anyone else's mail
    const two = await sim.runSim({ ...who, wait: 50, every: 10 });
    expect(two.ok).toBe(true);
    expect(two.campaignId).not.toBe(one.campaignId);
    const camps = await w.db.select().from(w.schema.kayCampaigns).where(eq(w.schema.kayCampaigns.id, one.campaignId));
    expect(camps[0]).toMatchObject({ stage: "complete", agentOn: false });
  });
  it("a check that fails is reported, not hidden", async () => {
    const write = w.claude.write;
    w.claude.write = () => ({ subject: "Hi", body: "Hi [name], want to join?" }); // the writer leaves a blank in: every draft is thrown away
    const r = await sim.runSim({ ...who, only: ["accepted"], wait: 20, every: 10 });
    w.claude.write = write;
    expect(r.ok).toBe(false);
    expect(r.lines.find((l) => !l.ok)).toMatchObject({ scenario: "accepted", check: "the agent wrote a first email" });
  });
});
