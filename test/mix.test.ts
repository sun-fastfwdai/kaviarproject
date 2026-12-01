import { describe, expect, it } from "vitest";
import { daysRan, mixCombos, mixCount, splitReviews } from "../src/lib/growth/mix-rules";

describe("mixCombos", () => {
  it("makes every pairing of two competitor ads and two reviews before repeating", () => {
    const c = mixCombos(2, 2, 4);
    expect(new Set(c.map((x) => `${x.rival}:${x.review}`)).size).toBe(4);
  });
  it("uses every competitor ad and every review before any twice", () => {
    const c = mixCombos(3, 2, 3);
    expect(new Set(c.map((x) => x.rival)).size).toBe(3);
    expect(new Set(c.map((x) => x.review)).size).toBe(2);
  });
  it("one competitor ad with several reviews gives one ad per review", () => {
    expect(mixCombos(1, 3, 3)).toEqual([{ rival: 0, review: 0 }, { rival: 0, review: 1 }, { rival: 0, review: 2 }]);
  });
  it("works with only competitor ads, only reviews, or neither", () => {
    expect(mixCombos(2, 0, 3).map((x) => x.rival)).toEqual([0, 1, 0]);
    expect(mixCombos(0, 2, 2).map((x) => x.review)).toEqual([0, 1]);
    expect(mixCombos(0, 0, 2)).toEqual([{ rival: null, review: null }, { rival: null, review: null }]);
  });
});

describe("mixCount", () => {
  it("one ad per pairing, between two and six", () => {
    expect(mixCount(2, 2)).toBe(4);
    expect(mixCount(1, 0)).toBe(2);
    expect(mixCount(4, 3)).toBe(6);
    expect(mixCount(0, 0)).toBe(3);
  });
});

describe("daysRan", () => {
  const today = new Date("2026-12-02T12:00:00Z");
  it("counts to the stop day, or to today while running", () => {
    expect(daysRan("2026-11-01", "2026-11-11", today)).toBe(10);
    expect(daysRan("2026-11-02", null, today)).toBe(30);
    expect(daysRan(null, null, today)).toBeNull();
  });
});

describe("splitReviews", () => {
  it("one review a line, quotes and repeats dropped", () => {
    expect(splitReviews("“Cleared my jawline in 3 weeks”\nCleared my jawline in 3 weeks\nok\nSmells great and absorbs fast")).toEqual(["Cleared my jawline in 3 weeks", "Smells great and absorbs fast"]);
  });
  it("keeps a review written over several lines when they are separated by blank lines", () => {
    expect(splitReviews("First line\nstill the first review\n\nSecond review here")).toEqual(["First line still the first review", "Second review here"]);
  });
});
