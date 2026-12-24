import { describe, expect, it } from "vitest";
import { metroOf, placeOf } from "../src/lib/creators/page-place";

describe("metroOf", () => {
  it("reads LA, NYC, and Miami from a bio or caption", () => {
    expect(metroOf("📍los angeles")).toEqual({ city: "los angeles", metro: "la" });
    expect(metroOf("nyc based mua")).toEqual({ city: "new york", metro: "new_york" });
    expect(metroOf("skincare girlie 📍miami, fl")).toEqual({ city: "miami", metro: "miami" });
  });

  it("keeps a smaller US city as other and a foreign city as intl", () => {
    expect(metroOf("DALLAS, TX")).toEqual({ city: "dallas", metro: "other" });
    expect(metroOf("london beauty creator")).toEqual({ city: "london", metro: "intl" });
    expect(metroOf("서울 메이크업")).toEqual({ city: "seoul", metro: "intl" });
    expect(metroOf("도쿄 여행")).toEqual({ city: "tokyo", metro: "intl" });
  });

  it("returns nothing when the text has no place", () => {
    expect(metroOf("grwm skincare routine")).toBeNull();
  });
});

describe("placeOf", () => {
  it("stores city, metro, and region from the model and captions", () => {
    expect(placeOf({
      city: "Los Angeles",
      region: "US",
      texts: ["grwm in la"],
    })).toEqual({ city: "los angeles", metro: "la", region: "US" });
  });

  it("falls back to captions, tags, and the crawl account when the model leaves place empty", () => {
    expect(placeOf({
      city: "",
      region: "",
      texts: ["weekend in brooklyn", "nyc"],
    })).toEqual({ city: "new york", metro: "new_york", region: "US" });

    expect(placeOf({
      city: "",
      region: "",
      texts: [],
      fallback: { city: "seoul", metro: "intl", region: "KR" },
    })).toEqual({ city: "seoul", metro: "intl", region: "KR" });
  });

  it("leaves place empty when nothing reliable is present", () => {
    expect(placeOf({ city: "", region: "", texts: ["holiday makeup"] })).toEqual({ city: "", metro: "", region: "" });
  });
});
