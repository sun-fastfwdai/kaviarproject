import { describe, expect, it } from "vitest";
import { clean, filterGraph, hookLines, pieces, respell, snap, texts, timeline, vttCues, type Variant } from "@/lib/creators/variants-rules";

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
  it("draws every text it numbers", () => {
    const hook = hookLines("Dry skin? Watch this night routine"), caps = timeline([{ from: 0, to: 6 }], cues);
    const g = filterGraph({ parts: [{ from: 0, to: 6 }], captions: caps, hook, w: 720, h: 1280, audio: true, font: "/f.ttf", file: (i) => `/t/${i}.txt` });
    expect(hook).toHaveLength(2);
    expect(g.match(/textfile=/g)).toHaveLength(texts(hook, caps).length);
    expect(g).toContain("concat=n=1:v=1:a=1");
  });
});
