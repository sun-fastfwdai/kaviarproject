import { describe, expect, it } from "vitest";
import { cleanEdit, editScript, lookOf, variantScript } from "../src/lib/creative/variants";

const look = { picture: "https://x.test/ad.png", bg: "#FFFFFF", ink: "#121212", accent: "#8B0000", brand: "PS", cta: "Shop now" };

describe("variantScript", () => {
  it("a Story keeps the ad whole on the brand background, in 9:16", () => {
    const s = variantScript("story", look) as { output_format: string; width: number; height: number; elements: { name: string; fit?: string; fill_color?: string }[] };
    expect([s.output_format, s.width, s.height]).toEqual(["jpg", 1080, 1920]);
    expect(s.elements.find((e) => e.name === "Ad")?.fit).toBe("contain");
    expect(s.elements.find((e) => e.name === "Background")?.fill_color).toBe("#FFFFFF");
  });
  it("the video is 8 seconds and ends on the brand and its button", () => {
    const s = variantScript("video", look) as { output_format: string; duration: number; elements: { name: string; time?: number; elements?: { text?: string }[] }[] };
    expect([s.output_format, s.duration]).toEqual(["mp4", 8]);
    const end = s.elements.find((e) => e.name === "End card");
    expect(end?.time).toBe(6);
    expect(end?.elements?.map((e) => e.text)).toEqual(["PS", "Shop now"]);
  });
});

describe("lookOf, editScript and cleanEdit", () => {
  it("takes the brand's roles, with defaults", () => {
    expect(lookOf([{ hex: "#000000", role: "Text" }, { hex: "#8B0000", role: "Accent" }])).toEqual({ bg: "#F3F2EF", ink: "#000000", accent: "#8B0000" });
  });
  it("only renders a 4:5 PNG with elements", () => {
    expect(cleanEdit(null)).toBeNull();
    expect(cleanEdit({ elements: [] })).toBeNull();
    const c = cleanEdit({ ...editScript("https://x.test/a.png"), width: 9999, output_format: "mp4" });
    expect(c?.output_format).toBe("png");
    expect(c?.width).toBe(1080);
  });
});
