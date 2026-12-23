import { describe, expect, it } from "vitest";
import { clampRetailIngest, clampRetailStart, retailAction, retailMethod } from "@/lib/retail/paths";
import { scoreBrandMatch } from "@/lib/retail/match";

describe("retail crawl control actions", () => {
  it("forwards status, start, stop, and ingest", () => {
    expect(retailAction("status")).toBe("status");
    expect(retailAction("start")).toBe("start");
    expect(retailAction("stop")).toBe("stop");
    expect(retailAction("ingest")).toBe("ingest");
  });
  it("does not forward list routes or an unknown path", () => {
    expect(retailAction("places")).toBeNull();
    expect(retailAction("csv")).toBeNull();
    expect(retailAction("../status")).toBeNull();
  });
  it("keeps status on GET and the writes on POST", () => {
    expect(retailMethod("status", "GET")).toBe(true);
    expect(retailMethod("status", "POST")).toBe(false);
    expect(retailMethod("start", "POST")).toBe(true);
    expect(retailMethod("ingest", "GET")).toBe(false);
  });
  it("caps a crawl run at 10000 domains and ingest at 1000000 places", () => {
    expect(JSON.parse(clampRetailStart(JSON.stringify({ limit: 9_000_000 }))).limit).toBe(10_000);
    expect(JSON.parse(clampRetailStart(JSON.stringify({ limit: 0 }))).limit).toBe(1);
    expect(JSON.parse(clampRetailStart("not-json")).limit).toBe(20);
    expect(JSON.parse(clampRetailIngest(JSON.stringify({ cap: 50_000 }))).cap).toBe(50_000);
    expect(JSON.parse(clampRetailIngest(JSON.stringify({ cap: 9_000_000 }))).cap).toBe(1_000_000);
    expect(JSON.parse(clampRetailIngest("{}")).cap).toBe(1_000_000);
    expect(JSON.parse(clampRetailIngest(JSON.stringify({ segment: "maternity" }))).segment).toBe("maternity");
    expect(JSON.parse(clampRetailIngest("{}")).segment).toBe("beauty");
  });
});

describe("brand match scoring", () => {
  const brand = { name: "Anua", category: "K-beauty skincare", identityCategory: "Sensitive-skin skincare", priceMin: 15, priceMax: 40 };
  it("scores a K-beauty cosmetics shop with email above a gift shop", () => {
    const beauty = scoreBrandMatch(brand, {
      name: "Glow Beauty Supply", categoryLabels: ["Cosmetics Store"], productCategories: ["skincare"],
      carriesKbeauty: true, acceptsNewBrands: true, priceMin: 18, priceMax: 36,
      emails: ["buyer@glow.example"], fsqEmail: null, instagram: "glowshop",
    });
    const gift = scoreBrandMatch(brand, {
      name: "Airport Gifts", categoryLabels: ["Gift Store"], productCategories: [],
      carriesKbeauty: false, acceptsNewBrands: false, priceMin: null, priceMax: null,
      emails: [], fsqEmail: null, instagram: null,
    });
    expect(beauty.score).toBeGreaterThan(gift.score);
    expect(beauty.score).toBeGreaterThanOrEqual(70);
    expect(beauty.why).toContain("K-beauty");
  });
});
