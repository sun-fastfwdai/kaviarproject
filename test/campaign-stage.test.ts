import { describe, expect, it } from "vitest";
import { STAGE_KEYS, opsQuery, stageCell } from "@/app/(brand)/brands/[slug]/creators/campaigns/stage";

describe("campaign stages", () => {
  it("has no Replied stage", () => {
    expect(STAGE_KEYS).not.toContain("replied");
  });

  it("opens a first reply from Replies", () => {
    expect(stageCell({ funnel: "awaiting_reply", inbounds: 1 }, true)).toBe("replied");
    expect(opsQuery({ funnel: "awaiting_reply", inbounds: 1 }, true)).toBe("queue=reply");
  });

  it("moves a second inbound into Negotiating", () => {
    expect(opsQuery({ funnel: "awaiting_reply", inbounds: 2 }, true)).toBe("stage=negotiating");
  });
});
