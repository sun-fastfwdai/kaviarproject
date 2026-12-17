import { describe, expect, it } from "vitest";
import { vttLines } from "@/lib/research/tikhub";

describe("TikTok captions", () => {
  it("become timed lines a brief can use", () => {
    expect(vttLines("WEBVTT\n\n\n00:00:00.000 --> 00:00:02.080\nAre these viral NAD plus serums worth it?\n\n00:00:02.160 --> 00:00:03.760\nShould you buy\nor not buy?\n\n00:01:03.500 --> 00:01:04.000\n<i>Buy</i>"))
      .toBe("0.0s: Are these viral NAD plus serums worth it?\n2.2s: Should you buy or not buy?\n63.5s: Buy");
  });
  it("are nothing when the file has no words", () => expect(vttLines("WEBVTT\n\n")).toBeNull());
});
