import { describe, expect, it } from "vitest";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { captionStrip, hookStrip } from "@/lib/creative/type-strip";
import { clean, filterGraph, hookLines, overlays, partInputs, pieces, quoted, respell, snap, timeline, vttCues, type Variant } from "@/lib/creators/variants-rules";
import { ffmpegPath, run } from "@/lib/creative/cut";

const VTT = "WEBVTT\n\n\n00:00:00.400 --> 00:00:01.920\nLet's get my skin ready for bed\n\n00:00:03.040 --> 00:00:05.040\nAs a girl with dry sensitive skin\n\n00:00:17.760 --> 00:00:20.720\nThis is Rom Collagen PDRN Core Jelly Mist\n\n00:00:43.520 --> 00:00:46.480\nJust look at how hydrated my skin looks";
const cues = vttCues(VTT);
const v = (parts: Variant["parts"], more: Partial<Variant> = {}): Variant => ({ kind: "opening", name: "Opens on the result", why: "x", hook: "My skin after one week", parts, captions: true, text: "t", headline: "h", ...more });

describe("ads from a creator's video", () => {
  it("reads TikTok's caption file with start and end", () => {
    expect(cues).toHaveLength(4);
    expect(cues[0]).toEqual({ from: 0.4, to: 1.92, text: "Let's get my skin ready for bed" });
    expect(cues[3].from).toBe(43.52);
  });
  it("spells a misheard brand name right and changes nothing else", () => {
    expect(respell(cues[2].text, [{ heard: "Rom", meant: "RAUME" }])).toBe("This is RAUME Collagen PDRN Core Jelly Mist");
    expect(respell("Romantic", [{ heard: "Rom", meant: "RAUME" }])).toBe("Romantic");
  });
  it("never cuts in the middle of a sentence", () => {
    const [p] = snap([{ from: 18.5, to: 45 }], cues, 55.7);
    expect(p.from).toBeLessThanOrEqual(17.76);
    expect(p.to).toBeGreaterThanOrEqual(46.48);
  });
  it("keeps parts inside the video and drops slivers", () => {
    expect(snap([{ from: -3, to: 2 }, { from: 50, to: 50.3 }, { from: 54, to: 90 }], cues, 55.7)).toEqual([{ from: 0, to: 2 }, { from: 54, to: 55.7 }]);
  });
  it("throws away a plan that is too short or too long", () => {
    expect(clean(v([{ from: 0, to: 2 }]), cues, 55.7)).toBeNull();
    expect(clean(v([{ from: 43.5, to: 46.5 }, { from: 0.4, to: 5.1 }]), cues, 55.7)?.parts).toHaveLength(2);
  });
  it("puts the creator's words where their part lands in the new ad", () => {
    const t = timeline([{ from: 43.4, to: 46.6 }, { from: 0.3, to: 2 }], cues);
    expect(t[0].text).toBe("Just look at how hydrated my skin looks");
    expect(t[0].from).toBeCloseTo(0.12, 1);
    expect(t[1].from).toBeCloseTo(3.3, 1);
  });
  it("splits long lines so captions stay big", () => {
    const p = pieces({ from: 10, to: 14, text: "I like to start with a gentle cleanser to remove dirt and oil" });
    expect(p.length).toBeGreaterThan(1);
    expect(p.every((x) => x.text.length <= 26)).toBe(true);
    expect(p.at(-1)!.to).toBeCloseTo(14, 1);
  });
  it("breaks the top text into two lines of about the same length", () => {
    expect(hookLines("Jelly texture, fine mist")).toEqual(["Jelly texture,", "fine mist"]);
    expect(hookLines("For dry skin")).toEqual(["For dry skin"]);
  });
  it("lays every text over the ad, once", () => {
    const hook = hookLines("Dry skin? Watch this night routine"), caps = timeline([{ from: 0, to: 6 }], cues), over = overlays(hook, caps, 1280);
    const g = filterGraph({ parts: [{ from: 0, to: 6 }], over, w: 720, h: 1280, audio: true });
    expect(hook).toHaveLength(2);
    expect(g.match(/overlay=/g)).toHaveLength(1 + caps.length);
    expect(g).not.toContain("drawtext");
  });
  it("only lets a real customer's words stand as a quote", () => {
    const said = ["My skin feels so hydrated, I love it!"];
    expect(quoted("“Feels so hydrated”", said)).toBe(true);
    expect(quoted("Cleared my acne in days", said)).toBe(false);
  });
});

// The same ffmpeg runs on our servers (Linux) as here. This cuts a real ad with words on it, so a missing part shows up in CI, not live.
describe("the video editor on this machine", () => {
  it("cuts an ad with words on top and captions", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ugc-test-")), bin = await ffmpegPath();
    try {
      const src = join(dir, "src.mp4"), out = join(dir, "ad.mp4"), frame = join(dir, "f.png");
      await run(bin, ["-y", "-f", "lavfi", "-i", "color=c=0x204060:s=360x640:d=6:r=30", "-f", "lavfi", "-i", "sine=d=6", "-c:v", "libx264", "-c:a", "aac", "-shortest", src]);
      const over = overlays(["For dry skin"], [{ from: 3.2, to: 4, text: "so hydrated" }], 1280);
      await writeFile(join(dir, "t0.png"), await hookStrip(["For dry skin"], 720));
      await writeFile(join(dir, "t1.png"), await captionStrip("so hydrated", 720));
      const parts = [{ from: 0, to: 2 }, { from: 3, to: 6 }], graph = filterGraph({ parts, over, w: 720, h: 1280, audio: true });
      await run(bin, ["-y", ...partInputs(src, parts), "-i", join(dir, "t0.png"), "-i", join(dir, "t1.png"), "-filter_complex", graph, "-map", "[v]", "-map", "[a]", "-c:v", "libx264", "-preset", "veryfast", "-c:a", "aac", out]);
      // A white box sits at the top at one second, and is gone at four and a half.
      const white = async (t: number) => { await run(bin, ["-y", "-ss", String(t), "-i", out, "-frames:v", "1", "-vf", "crop=200:60:260:150,scale=1:1", "-f", "rawvideo", "-pix_fmt", "gray", frame]); return (await readFile(frame))[0]; };
      expect(await white(1)).toBeGreaterThan(130);
      expect(await white(4.5)).toBeLessThan(90);
    } finally { await rm(dir, { recursive: true, force: true }); }
  }, 60_000);
  it("opens on a late moment and goes back, at the right length", async () => {
    const dir = await mkdtemp(join(tmpdir(), "ugc-test-")), bin = await ffmpegPath();
    try {
      // Black for 15 seconds, then white.
      const src = join(dir, "src.mp4"), out = join(dir, "ad.mp4"), frame = join(dir, "f.gray");
      await run(bin, ["-y", "-f", "lavfi", "-i", "color=c=black:s=360x640:d=15:r=30", "-f", "lavfi", "-i", "color=c=white:s=360x640:d=5:r=30", "-f", "lavfi", "-i", "sine=d=20", "-filter_complex", "[0:v][1:v]concat=n=2[v]", "-map", "[v]", "-map", "2:a", "-c:v", "libx264", "-preset", "ultrafast", "-c:a", "aac", src]);
      const parts = [{ from: 16, to: 18 }, { from: 1, to: 4 }, { from: 15.5, to: 16.5 }];
      await run(bin, ["-y", ...partInputs(src, parts), "-filter_complex", filterGraph({ parts, over: [], w: 720, h: 1280, audio: true }), "-map", "[v]", "-map", "[a]", "-c:v", "libx264", "-preset", "ultrafast", "-c:a", "aac", out]);
      const shade = async (t: number) => { await run(bin, ["-y", "-ss", String(t), "-i", out, "-frames:v", "1", "-vf", "scale=1:1", "-f", "rawvideo", "-pix_fmt", "gray", frame]); return (await readFile(frame))[0]; };
      expect([await shade(0.1), await shade(1.8), await shade(2.2), await shade(4.8), await shade(5.2)].map((x) => (x > 128 ? "white" : "black"))).toEqual(["white", "white", "black", "black", "white"]);
      const { stderr } = await run(bin, ["-i", out, "-f", "null", "-"]), [, m, sec] = /Duration: 00:(\d+):([\d.]+)/.exec(stderr)!;
      expect(Number(m) * 60 + Number(sec)).toBeCloseTo(6, 0);
    } finally { await rm(dir, { recursive: true, force: true }); }
  }, 60_000);
});
