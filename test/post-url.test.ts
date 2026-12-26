import { describe, expect, it } from "vitest";
import { parseLiveLink, videoKey } from "@/lib/creators/post-url";
import { authorOfInstagram, authorOfTikTok } from "@/lib/tikhub/read-post";

describe("a live video link", () => {
  it("reads a TikTok video, its handle and its id", () => {
    expect(parseLiveLink("https://www.tiktok.com/@katia.pool/video/7701755311429864735?is_from_webapp=1")).toEqual({
      url: "https://www.tiktok.com/@katia.pool/video/7701755311429864735?is_from_webapp=1",
      platform: "tiktok", handle: "katia.pool", video: "7701755311429864735",
    });
  });
  it("reads an Instagram reel, including one that names the account", () => {
    expect(parseLiveLink("https://www.instagram.com/reel/DfFSshrRHRa/")).toMatchObject({ platform: "instagram", handle: null, video: "DfFSshrRHRa" });
    expect(parseLiveLink("https://www.instagram.com/katia.pool/reel/DfFSshrRHRa/")).toMatchObject({ platform: "instagram", handle: "katia.pool", video: "DfFSshrRHRa" });
  });
  it("keeps a short TikTok link so TikHub can open it", () => {
    expect(parseLiveLink("https://vm.tiktok.com/ZMabcdef/")).toMatchObject({ platform: "tiktok", handle: null, video: null });
  });
  it("asks for a TikTok or Instagram https link", () => {
    expect(parseLiveLink("not a link")).toEqual({ error: "Paste the full link, starting with https://" });
    expect(parseLiveLink("https://youtube.com/watch?v=1")).toEqual({ error: "Paste a TikTok or Instagram video link." });
    expect(parseLiveLink("http://www.tiktok.com/@a/video/12345")).toMatchObject({ url: "https://www.tiktok.com/@a/video/12345", platform: "tiktok" });
  });
  it("treats two copies of the same video as one", () => {
    expect(videoKey("https://www.tiktok.com/@a/video/1?x=1")).toBe(videoKey("https://www.tiktok.com/@a/video/1"));
  });
});

describe("who posted the video", () => {
  it("reads the TikTok handle from TikHub", () => {
    expect(authorOfTikTok({ data: { aweme_detail: { author: { unique_id: "katia.pool", nickname: "Katia Pool" } } } })).toEqual({ handle: "katia.pool", name: "Katia Pool" });
  });
  it("reads the Instagram handle from TikHub", () => {
    expect(authorOfInstagram({ data: { user: { username: "katia.pool", full_name: "Katia Pool" } } })).toEqual({ handle: "katia.pool", name: "Katia Pool" });
  });
});
