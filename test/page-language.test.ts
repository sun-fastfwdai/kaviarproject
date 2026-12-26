import { describe, expect, it } from "vitest";
import { languageOf } from "../src/lib/creators/page-language";

describe("languageOf", () => {
  it("stores full language names instead of ISO codes", () => {
    expect(languageOf("en", [])).toBe("english");
    expect(languageOf("EN", [])).toBe("english");
    expect(languageOf("english", [])).toBe("english");
    expect(languageOf("de", [])).toBe("german");
    expect(languageOf("spanish|en", [])).toBe("spanish|english");
  });

  it("falls back to captions when the model leaves language empty", () => {
    expect(languageOf("", [{ caption: "오늘 서울 카페" }])).toBe("korean");
    expect(languageOf("", [{ caption: "holiday makeup routine" }])).toBe("english");
    expect(languageOf("", [{ caption: "✨" }])).toBe("");
  });
});
