import { describe, expect, it } from "vitest";
import { tiktokPostAttempts } from "../src/lib/creators/page-enrich-posts";

describe("tiktokPostAttempts", () => {
  it("asks TikHub by sec_user_id alone before falling back to unique_id", () => {
    const attempts = tiktokPostAttempts("sweetteataylor", "SEC123");
    expect(attempts[0]).toEqual({
      path: "/api/v1/tiktok/app/v3/fetch_user_post_videos",
      params: { sec_user_id: "SEC123", count: "20", max_cursor: "0", sort_type: "0" },
    });
    expect(attempts.some((attempt) => attempt.params.sec_user_id && attempt.params.unique_id)).toBe(false);
    expect(attempts.at(-1)?.params).toMatchObject({ unique_id: "sweetteataylor" });
  });

  it("uses unique_id only when no sec_uid is stored", () => {
    const attempts = tiktokPostAttempts("sweetteataylor", "");
    expect(attempts.every((attempt) => !attempt.params.sec_user_id && !attempt.params.secUid)).toBe(true);
    expect(attempts[0]?.params.unique_id).toBe("sweetteataylor");
  });
});
