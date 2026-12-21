/** A creator's video cut into ads for real: one that starts late, one removed and made again, and one whose server died halfway. */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, eq } from "drizzle-orm";
import { startWorld, type World } from "./world";

vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, updateTag: () => {} }));

let w: World;
beforeAll(async () => { w = await startWorld("remake"); }, 120_000);
afterAll(async () => { await w?.stop(); });

describe("ads cut from a creator's video", () => {
  it("come out at the right length, can be made again once removed, and carry on after a crash", async () => {
    const { ffmpegPath, run } = await import("@/lib/creative/cut"), { saveAsset, readAssets } = await import("@/lib/assets/storage"), U = await import("@/lib/creators/variants");
    const N = w.schema.agentNotes, A = w.schema.ads, brand = await w.brand("Cut"), post = randomUUID(), batch = randomUUID(), me = { id: w.member.id };
    const dir = await mkdtemp(join(tmpdir(), "ugc-test-")), bin = await ffmpegPath();
    const seconds = async (url: string) => {
      const [f] = await readAssets(eq(w.schema.brandAssets.id, url.split("/").pop()!), 1), p = join(dir, "out.mp4");
      await writeFile(p, f.data);
      const e = await run(bin, ["-i", p, "-f", "null", "-"]);
      return Number(/Duration: 00:00:([\d.]+)/.exec(e.stderr)![1]);
    };
    const shown = async () => (await U.planShown(brand.id, post))!, item = async (i: number) => (await shown()).items[i];
    try {
      const src = join(dir, "src.mp4");
      await run(bin, ["-y", "-f", "lavfi", "-i", "testsrc=s=360x640:d=12:r=30", "-f", "lavfi", "-i", "sine=d=12", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", src]);
      const data = await readFile(src), [asset] = await saveAsset({ brandId: brand.id, kind: "video", name: "Video", mime: "video/mp4", size: data.length, data, createdBy: me.id });
      const v = (name: string, parts: { from: number; to: number }[]) => ({ kind: "opening", name, why: "x", hook: "", parts, captions: false, text: "t", headline: "h" });
      const note = (key: string, body: Record<string, unknown>) => w.db.insert(N).values({ brandId: brand.id, key, body, factsHash: "kaviar", model: "kaviar" } as typeof N.$inferInsert);
      await note(`ugc-read:${post}`, { post, asset: asset.id, seconds: 12, w: 360, h: 640, audio: true, cues: [], cuts: [], caption: "", views: null, handle: "@x", creator: "X", campaign: "C", campaignId: randomUUID(), url: "" });
      await note(`ugc-plan:${batch}`, { at: new Date().toISOString(), post, fixes: [], product: null, variants: [v("Starts late", [{ from: 9, to: 11 }, { from: 1, to: 3 }]), v("In order", [{ from: 0, to: 2 }, { from: 4, to: 5 }])] });
      // The state a server leaves behind when it dies while cutting.
      await note(`ugc-job:${post}`, { post, step: "cut", batch, picks: [0, 1], now: [0, 1], failed: {}, error: null, beat: "2026-01-01T00:00:00.000Z", tries: 1, by: me.id });

      expect(await U.resumeStuck()).toBe(1);
      expect((await shown()).step).toBe("done");
      expect([(await item(0)).state, (await item(1)).state]).toEqual(["made", "made"]);
      const first = (await item(0)).ad!;
      expect(await seconds(first.video)).toBeCloseTo(4, 0);

      await U.setUgcStatus(brand.id, first.id, "rejected");
      expect(await item(0)).toMatchObject({ state: "ready", removed: true, ad: null });
      expect((await U.ugcJobs(brand.id)).find((j) => j.post === post)).toMatchObject({ total: 2, made: 1 });

      const again = await U.startCuts(brand as Parameters<typeof U.startCuts>[0], me, post, [0]);
      if (!("job" in again)) throw new Error(again.error);
      await U.workOn(brand as Parameters<typeof U.workOn>[0], again.job);
      const second = await item(0);
      expect(second).toMatchObject({ state: "made", removed: false });
      expect(second.ad!.id).not.toBe(first.id);
      const rows = await w.db.select({ status: A.status }).from(A).where(and(eq(A.brandId, brand.id), eq(A.position, 0)));
      expect(rows.map((r) => r.status).sort()).toEqual(["rejected", "review"]);
      expect(await U.ugcAds(brand.id)).toHaveLength(2);
    } finally { await rm(dir, { recursive: true, force: true }); }
  }, 90_000);
});
