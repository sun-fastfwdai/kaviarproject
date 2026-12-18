import { describe, expect, it } from "vitest";
import { spoken } from "@/components/creators/ad";

describe("what a video says", () => {
  it("joins caption scraps into sentences and keeps when each starts", () => {
    expect(spoken("0.0s: The influencer is telling you\n1.0s: to pay over $80 for a serum.\n4.0s: You have perfect skin.")).toEqual([{ at: 0, text: "The influencer is telling you to pay over $80 for a serum." }, { at: 4, text: "You have perfect skin." }]);
  });
  it("leaves a transcript without times line by line", () => expect(spoken("One line\nAnother")).toEqual([{ at: null, text: "One line" }, { at: null, text: "Another" }]));
  it("has nothing to say for an empty one", () => expect(spoken(null)).toEqual([]));
});
