import { describe, expect, it } from "vitest";
import { topicsOf } from "@/lib/creators/discover";

const b = (category: string | null, scan: string | null = null) => ({ id: "x", name: "x", category, portal: scan ? { scan: { info: { category: scan } } } as never : {} });

describe("Discover for a brand with no competitors yet", () => {
  it("searches by what the brand sells, best guess first", () => {
    expect(topicsOf(b("Beauty retail · K-Beauty multi-brand store"))).toEqual(["Beauty", "K-Beauty"]);
    expect(topicsOf(b("Skincare · dermatologist-led"))).toEqual(["Skincare"]);
    expect(topicsOf(b("Skincare"))).toEqual(["Skincare"]);
  });
  it("falls back to what Cleo read on the website", () => {
    expect(topicsOf(b(null, "K-Beauty & lifestyle distribution · B2B"))).toEqual(["K-Beauty lifestyle", "K-Beauty"]);
  });
  it("has nothing to search when nothing is known", () => {
    expect(topicsOf(b(null))).toEqual([]);
    expect(topicsOf(b("Retail · B2B"))).toEqual([]);
  });
});
