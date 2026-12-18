import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/seo/run", () => ({ read: async () => null, write: async () => undefined }));
const { countOf } = await import("@/lib/research/foreplay");

describe("how many ads a search found", () => {
  it("is the total the ad library sends with each page", () => expect(countOf({ data: [], metadata: { cursor: "x", count: 1240 } })).toBe(1240));
  it("is unknown when the library does not say", () => {
    expect(countOf({ data: [] })).toBeNull();
    expect(countOf({ metadata: { count: null } })).toBeNull();
    expect(countOf({ metadata: { count: "many" } })).toBeNull();
    expect(countOf(null)).toBeNull();
  });
});
