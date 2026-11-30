import { describe, expect, it } from "vitest";
import { forecastDemand } from "@/lib/growth/forecast";

const repeat = (pattern: number[], days: number) => Array.from({ length: days }, (_, i) => pattern[i % pattern.length]);

describe("forecastDemand — sales forecast from the product's own days", () => {
  it("says zero for a product that never sold", () => {
    expect(forecastDemand([0, 0, 0])).toMatchObject({ perDay: 0, low: 0, high: 0 });
  });
  it("finds a steady pace and a range around it", () => {
    const f = forecastDemand(repeat([3], 120));
    expect(f.perDay).toBeCloseTo(3, 1);
    expect(f.low).toBeLessThan(3); expect(f.high).toBeGreaterThan(3);
    expect(f.error).toBe(0);
  });
  it("picks up a weekly pattern when sales follow the week", () => {
    const f = forecastDemand(repeat([1, 1, 1, 1, 1, 6, 6], 182));
    expect(f.method).toBe("weekly");
    // The next 30 days: four whole weeks (68) and the two quiet days that follow (1 + 1).
    expect(f.perDay).toBeCloseTo(70 / 30, 2);
  });
  it("handles a product that sells on few days", () => {
    const f = forecastDemand(repeat([0, 0, 0, 0, 2, 0, 0, 0, 0, 0], 200));
    expect(f.perDay).toBeGreaterThan(0.1); expect(f.perDay).toBeLessThan(0.35);
  });
  it("follows a recent rise rather than the old average", () => {
    const f = forecastDemand([...repeat([1], 150), ...repeat([5], 60)]);
    expect(f.perDay).toBeGreaterThan(3.5);
  });
  it("falls back to the average, untested, with little history", () => {
    const f = forecastDemand([1, 0, 2, 1, 0, 1, 1, 0, 2, 1]);
    expect(f.method).toBe("average"); expect(f.error).toBeNull();
  });
});
