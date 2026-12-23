import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", async () => ({ db: {}, schema: await vi.importActual("@/lib/db/schema") }));
const { shownToBrand, unnamedPost } = await import("@/lib/creators/brand-view");
const { withoutName } = await import("@/lib/creators/parcel");
type View = Parameters<typeof shownToBrand>[0];

// The creator list is internal: a brand that has it can hire the creators around Kaviar. Nothing that names a creator may reach a brand.
const post = { id: "p1", creator: "Katia Pool", handle: "@katia.pool", url: "https://www.tiktok.com/@katia.pool/video/7701755311429864735", campaignId: "c1", campaign: "RAUME X Kay&co", stat: null };
const person = (status: string, signed: boolean, shipping: string | null) => ({ id: status, name: "Katia Pool", handle: "katia.pool", platform: "tiktok", followers: 52000, status, shipping, signed });
const view = {
  id: "c1", title: "RAUME X Kay&co", product: "Jelly mist", image: null, tone: null, due: null, stage: "live", invited: 3, accepted: 2, videos: 2, approved: 1, ads: 1, ships: true,
  creators: [person("approved", true, "delivered"), person("accepted", true, "shipped"), person("declined", false, null)],
  content: [{ id: "v1", creator: "Katia Pool", label: "Video", status: "approved", mime: "video/mp4", at: "2026-12-01", href: post.url }],
  published: [{ id: "a1", briefId: "b1", name: "Night routine", mime: "video/mp4", size: 1, published: "2026-12-10T00:00:00Z", createdAt: "2026-12-01T00:00:00Z", uploadId: null, creator: "Katia Pool" }],
} as unknown as View;

describe("what a brand sees of its creators", () => {
  it("a video keeps its numbers and platform but loses the name, handle and link", () => {
    const p = unnamedPost(post);
    expect(p).toMatchObject({ creator: "", handle: "", url: null, platform: "tiktok", campaignId: "c1", campaign: "RAUME X Kay&co" });
    expect(JSON.stringify(p)).not.toMatch(/katia/i);
  });
  it("a campaign shows progress as numbers and no one's name", () => {
    const c = shownToBrand(view, 1);
    expect(c.progress).toEqual({ creators: 2, signed: 2, delivered: 1, approved: 1, posted: 1 });
    expect(JSON.stringify(c)).not.toMatch(/katia|followers|52000|tiktok\.com/i);
  });
  it("an address is only a place: no name, handle or email, however they wrote it", () => {
    const who = ["Katia Pool", "Katia Pool", "katia.pool", "katia@pool.example"];
    for (const line of ["Katia Pool\n12 Elm Street, Austin, TX 78701", "KATIA POOL, 12 Elm Street, Austin, TX 78701", "12 Elm Street, Austin, TX 78701 (@katia.pool, katia@pool.example)", "c/o Katia Pool\n12 Elm Street, Austin, TX 78701"]) {
      const shown = withoutName(line, who);
      expect(shown).toContain("12 Elm Street, Austin, TX 78701");
      expect(shown).not.toMatch(/katia|@/i);
    }
  });
});
