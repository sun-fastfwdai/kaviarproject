import { describe, expect, it } from "vitest";
import { cleanIdentity, filled, hexOf, identityBrief } from "../src/lib/brand/identity-rules";

describe("cleanIdentity", () => {
  it("bounds every field, drops repeats and bad colours", () => {
    const i = cleanIdentity({ what: "  Korean biotech skincare  ", claims: ["Calm", "calm", ""], use: ["“clear without the burn”"], colors: [{ hex: "fff", role: "Background" }, { hex: "#FFFFFF", role: "x" }, { hex: "red" }], audiences: [{ name: "", context: "x" }, { name: "Adult acne women", context: "25–40" }] }, "2026-12-02");
    expect(i.what).toBe("Korean biotech skincare");
    expect(i.claims).toEqual(["Calm"]);
    expect(i.use).toEqual(["clear without the burn"]);
    expect(i.colors).toEqual([{ hex: "#FFFFFF", role: "Background" }]);
    expect(i.audiences).toEqual([{ name: "Adult acne women", context: "25–40" }]);
    expect(i.at).toBe("2026-12-02");
    expect(i.logo).toBeNull();
  });
  it("reads hex in any common form", () => {
    expect(hexOf("#1aa7c8")).toBe("#1AA7C8");
    expect(hexOf("abc")).toBe("#AABBCC");
    expect(hexOf("blue")).toBeNull();
  });
});

describe("filled and identityBrief", () => {
  it("counts the five parts and hands agents a compact block", () => {
    const i = cleanIdentity({ what: "x", tone: "calm", audiences: [{ name: "A", context: "" }] });
    expect(filled(i)).toEqual({ done: 3, of: 5 });
    expect(filled(null)).toEqual({ done: 0, of: 5 });
    expect(identityBrief(i)?.toneOfVoice).toBe("calm");
    expect(identityBrief(null)).toBeNull();
  });
});
