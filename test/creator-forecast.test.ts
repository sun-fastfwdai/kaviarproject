import { expect, it, vi } from "vitest";
import { FOLLOWER_FEE_KNOTS, feeQuote, followerFee, gmvFee } from "@/lib/creators/forecast/fee";
import { F1, F7, replyQuote } from "@/lib/creators/forecast/reply";
import { simulate } from "@/lib/creators/forecast/simulate";
import { brandDailySends, sendDaysFor } from "@/lib/creators/forecast/sending";

it("hits every follower knot", () => {
  for (const [followers, fee] of FOLLOWER_FEE_KNOTS) {
    expect(Math.abs(followerFee(followers) - fee)).toBeLessThanOrEqual(0.05);
  }
});

it("takes the higher of the follower curve and the GMV curve", () => {
  expect(feeQuote(0, 80_000).typical).toBe(Math.round(followerFee(80_000)));
  expect(feeQuote(270_000, 1_000).typical).toBe(Math.round(gmvFee(270_000)));
  expect(Math.abs(gmvFee(50_000) - 62)).toBeLessThanOrEqual(1);
});

it("keeps the Weibull prior and the cold reply quote", () => {
  expect(Math.abs(F1 - 0.47)).toBeLessThanOrEqual(1e-9);
  expect(Math.abs(F7 - 0.91)).toBeLessThanOrEqual(1e-9);
  const quote = replyQuote(0, 5_000);
  expect(quote.p7).toBeCloseTo(0.0144, 10);
  expect(quote.pi).toBeCloseTo(0.0144 / 0.91, 10);
});

it("returns a zero range when nobody is in the plan", () => {
  expect(simulate([], [], [], [], [], 0).nothing).toBe(1);
});

it("pays the fee and the ad share only on the runs where the creator posts", () => {
  vi.spyOn(Math, "random").mockReturnValue(0);
  const range = simulate([1], [1_000], [200], [50], [0.25], 0.1);
  expect(range.gmv.mid).toBe(200);
  expect(range.profit.mid).toBe(80);
  vi.restoreAllMocks();
});

it("sends nothing when no mailbox can send, and stops three weeks before the end", () => {
  expect(brandDailySends(0, 30)).toBe(0);
  expect(brandDailySends(1, 30)).toBe(30);
  expect(brandDailySends(1, 100)).toBe(50);
  expect(brandDailySends(2, 30)).toBe(30);
  expect(sendDaysFor(28)).toBe(7);
  expect(sendDaysFor(14)).toBe(0);
});
