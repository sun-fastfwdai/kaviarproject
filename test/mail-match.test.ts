import { describe, expect, it } from "vitest";
import { matchThreadToCreator, ourAddressSet } from "@/lib/mail/match";

const recipients = [
  { campaignInfluencerId: "ci-ada", email: "ada@example.com" },
  { campaignInfluencerId: "ci-bea", email: "bea@example.com" },
];
const ours = ourAddressSet(["brand@local.test", "Brand Desk <other@local.test>"]);

describe("match thread to creator", () => {
  it("lets a known gmail thread id win", () => {
    const match = matchThreadToCreator(
      "thread-1",
      [{ from: "stranger@example.com", to: "brand@local.test" }],
      [{ gmailThreadId: "thread-1", campaignInfluencerId: "ci-ada" }],
      recipients,
      ours,
    );
    expect(match).toEqual({ campaignInfluencerId: "ci-ada", matchedBy: "threadId" });
  });

  it("matches From or To when the thread is new", () => {
    expect(matchThreadToCreator(
      "thread-new",
      [{ from: "Ada <ada@example.com>", to: "brand@local.test" }],
      [],
      recipients,
      ours,
    )).toEqual({ campaignInfluencerId: "ci-ada", matchedBy: "address" });

    expect(matchThreadToCreator(
      "thread-new",
      [{ from: "brand@local.test", to: "bea@example.com" }],
      [],
      recipients,
      ours,
    )).toEqual({ campaignInfluencerId: "ci-bea", matchedBy: "address" });
  });

  it("ignores our own addresses", () => {
    expect(matchThreadToCreator(
      "thread-ours",
      [{ from: "brand@local.test", to: "other@local.test" }],
      [],
      recipients,
      ours,
    )).toBeNull();
  });
});
