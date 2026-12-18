import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ db: {}, schema: {} }));
vi.mock("@/lib/seo/run", () => ({ read: vi.fn(), write: vi.fn() }));

const link = (kind: string, hours: number) => `https://p16-common-sign.tiktokcdn-us.com/${kind}.jpeg?x-expires=${Math.floor(Date.now() / 1000) + hours * 3600}&x-signature=x`;
const video = (id: string, hours = 6) => ({ code: 200, data: { aweme_detail: { aweme_id: id, author: { unique_id: "someone" }, video: { cover: { url_list: [link("cover", hours)] }, play_addr: { url_list: [link("video", hours)] } } } } });

describe("a new link for a TikTok video whose own has ended", () => {
  const asked = vi.fn();
  beforeEach(() => { vi.resetModules(); vi.stubEnv("TIKHUB_API_KEY", "test"); asked.mockReset(); vi.stubGlobal("fetch", asked); });
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

  it("is looked up once while it lasts, however many cards ask", async () => {
    asked.mockImplementation(async () => Response.json(video("7301234567890")));
    const { thFresh } = await import("@/lib/research/tikhub");
    const [a, b] = await Promise.all([thFresh("7301234567890"), thFresh("7301234567890")]);
    expect(a?.cover).toContain("cover.jpeg"); expect(b?.video).toContain("video.jpeg"); expect(a!.until).toBeGreaterThan(Date.now());
    await thFresh("7301234567890");
    expect(asked).toHaveBeenCalledTimes(1);
  });
  it("is asked for again after a failure, and never for anything but a video's number", async () => {
    asked.mockResolvedValueOnce(new Response("no", { status: 404 })).mockImplementation(async () => Response.json(video("7301234567890")));
    const { thFresh } = await import("@/lib/research/tikhub");
    expect(await thFresh("7301234567890")).toBeNull();
    expect((await thFresh("7301234567890"))?.cover).toContain("cover.jpeg");
    asked.mockClear();
    expect(await thFresh("../x")).toBeNull(); expect(asked).not.toHaveBeenCalled();
  });
  it("is not given when the answer is about another video", async () => {
    asked.mockImplementation(async () => Response.json(video("999999")));
    const { thFresh } = await import("@/lib/research/tikhub");
    expect(await thFresh("7301234567890")).toBeNull();
  });
});

describe("when a picture link ends", () => {
  it("is read from TikTok's and Instagram's links, and unknown for the rest", async () => {
    const { linkEnds } = await import("@/lib/research/link-ends");
    expect(linkEnds("https://p16.tiktokcdn-us.com/a.jpeg?x-expires=1797595200&x-signature=x")).toBe(1797595200_000);
    expect(linkEnds("https://scontent.cdninstagram.com/a.jpg?oe=6B25A900")).toBe(0x6b25a900 * 1000);
    expect(linkEnds("https://r2.foreplay.co/a.jpg")).toBeNull(); expect(linkEnds(null)).toBeNull(); expect(linkEnds("not a link")).toBeNull();
  });
});
