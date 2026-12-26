/** TikHub user-post lookups. `unique_id` currently returns empty pages, and
 *  mixing it with `sec_user_id` keeps that empty result, so secured calls
 *  send `sec_user_id` alone. */
export function tiktokPostAttempts(username: string, secUid?: string | null) {
  const page = { count: "20", max_cursor: "0", sort_type: "0" };
  const attempts: { path: string; params: Record<string, string> }[] = [];
  const sec = (secUid ?? "").trim();
  if (sec) {
    attempts.push(
      { path: "/api/v1/tiktok/app/v3/fetch_user_post_videos", params: { sec_user_id: sec, ...page } },
      { path: "/api/v1/tiktok/app/v3/fetch_user_post_videos_v2", params: { sec_user_id: sec, ...page } },
      { path: "/api/v1/tiktok/web/fetch_user_post", params: { secUid: sec, cursor: "0", count: "20" } },
    );
  }
  attempts.push(
    { path: "/api/v1/tiktok/app/v3/fetch_user_post_videos", params: { unique_id: username, ...page } },
    { path: "/api/v1/tiktok/app/v3/fetch_user_post_videos_v2", params: { unique_id: username, ...page } },
  );
  return attempts;
}
