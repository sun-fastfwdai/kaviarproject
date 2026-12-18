import { describe, expect, it } from "vitest";
import { first, vttLines, stillGood } from "@/lib/research/tikhub";

describe("TikTok captions", () => {
  it("become timed lines a brief can use", () => {
    expect(vttLines("WEBVTT\n\n\n00:00:00.000 --> 00:00:02.080\nAre these viral NAD plus serums worth it?\n\n00:00:02.160 --> 00:00:03.760\nShould you buy\nor not buy?\n\n00:01:03.500 --> 00:01:04.000\n<i>Buy</i>"))
      .toBe("0.0s: Are these viral NAD plus serums worth it?\n2.2s: Should you buy or not buy?\n63.5s: Buy");
  });
  it("are nothing when the file has no words", () => expect(vttLines("WEBVTT\n\n")).toBeNull());
});

describe("TikTok pictures", () => {
  const at = (...x: string[]) => ({ url_list: x.map((n) => `https://p16.tiktokcdn-us.com/a~${n}?x=1`) });
  it("are the JPEG when the first in the list is Apple-only", () => expect(first(at("q70.heic", "q70.heic", "q70.jpeg"))).toContain("q70.jpeg"));
  it("are anything a browser shows when there is no JPEG", () => expect(first(at("q70.heic", "origin.image"))).toContain("origin.image"));
  it("are nothing when no browser can show them", () => expect(first(at("q70.heic"))).toBeNull());
});

describe("a kept TikTok page", () => {
  const now = Date.parse("2026-12-18T17:36:00Z"), cover = (iso: string) => `https://p16-common-sign.tiktokcdn-us.com/a.jpeg?x-expires=${Date.parse(iso) / 1000}&x-signature=x`;
  const page = (at: string, ends: string | null) => ({ at, posts: [{ cover: ends ? cover(ends) : null }] }) as unknown as Parameters<typeof stillGood>[0];
  it("is read again once its pictures have stopped loading, even on the same day", () => {
    expect(stillGood(page("2026-12-18T06:31:33Z", "2026-12-18T12:00:00Z"), now)).toBe(false); // Medicube, Dec 18: every card was blank
    expect(stillGood(page("2026-12-18T14:00:00Z", "2026-12-19T12:00:00Z"), now)).toBe(true);
  });
  it("is kept a day at most, and one just read is not read in a loop", () => {
    expect(stillGood(page("2026-12-17T10:00:00Z", null), now)).toBe(false);
    expect(stillGood(page("2026-12-18T10:00:00Z", null), now)).toBe(true);
    expect(stillGood(page("2026-12-18T17:33:00Z", "2026-12-18T17:38:00Z"), now)).toBe(true);
  });
});
