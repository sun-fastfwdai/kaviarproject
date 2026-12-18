import { describe, expect, it } from "vitest";
import { readInstagram, readTikTok, snapshotOf } from "@/lib/tikhub/read-post";

const at = "2026-12-17T00:00:00.000Z";

describe("TikHub post reading", () => {
  it("reads a TikTok video, its webp cover, and the current counts", () => {
    const snap = readTikTok({
      code: 200,
      data: {
        aweme_detail: {
          desc: "unbox",
          create_time: 1_700_000_000,
          statistics: { play_count: 197, digg_count: 16, comment_count: 4, share_count: 0, collect_count: 1 },
          video: {
            cover: { url_list: ["https://cdn.example/cover.heic"] },
            dynamic_cover: { url_list: ["https://cdn.example/cover.webp"] },
            play_addr: { url_list: ["https://cdn.example/play.mp4"] },
            play_addr_h264: { url_list: ["https://cdn.example/h264.mp4"] },
          },
        },
      },
    }, at);
    expect(snap).toMatchObject({
      views: 197, likes: 16, comments: 4, shares: 0, saves: 1,
      cover: "https://cdn.example/cover.webp", video: "https://cdn.example/h264.mp4", caption: "unbox", fetchedAt: at,
    });
    expect(snap.error).toBeUndefined();
  });

  it("says when TikTok returned no video", () => {
    expect(readTikTok({ code: 200, data: {}, message: "missing" }, at).error).toBe("This video isn’t available.");
  });

  it("reads an Instagram reel's plays, likes, and file", () => {
    const snap = readInstagram({
      data: {
        shortcode: "DfFSshrRHRa",
        video_url: "https://cdn.example/reel.mp4",
        display_url: "https://cdn.example/reel.jpg",
        video_play_count: 463,
        video_view_count: 463,
        reshare_count: 3,
        edge_media_preview_like: { count: 31 },
        edge_media_to_parent_comment: { count: 12 },
        edge_media_to_caption: { edges: [{ node: { text: "the reel" } }] },
        taken_at_timestamp: 1_700_000_000,
      },
    }, at);
    expect(snap).toMatchObject({ views: 463, likes: 31, comments: 12, shares: 3, video: "https://cdn.example/reel.mp4", caption: "the reel" });
  });

  it("keeps a stored snapshot and drops a row that was never fetched", () => {
    expect(snapshotOf({ views: 10, likes: null, comments: 1, shares: 0, saves: null, cover: null, video: null, caption: null, postedAt: null, fetchedAt: at })?.views).toBe(10);
    expect(snapshotOf({ views: 10 })).toBeNull();
  });
});
