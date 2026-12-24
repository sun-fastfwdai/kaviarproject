import { describe, expect, it, vi } from "vitest";
import { enrichRetryable, withCreatorRetry } from "../src/lib/creators/page-enrich-retry";

describe("enrichRetryable", () => {
  it("retries empty TikHub pages and transient provider errors", () => {
    expect(enrichRetryable(new Error("TikHub returned no videos."))).toBe(true);
    expect(enrichRetryable(new Error("TikHub: fetch failed"))).toBe(true);
    expect(enrichRetryable(Object.assign(new Error("OpenRouter 429"), { status: 429 }))).toBe(true);
    expect(enrichRetryable(new Error("fetch failed"))).toBe(true);
    expect(enrichRetryable(new Error("The operation was aborted due to timeout"))).toBe(true);
  });

  it("does not retry a missing TikTok user or unset keys", () => {
    expect(enrichRetryable(Object.assign(new Error("TikTok user does not exist."), { status: 404 }))).toBe(false);
    expect(enrichRetryable(new Error("TIKHUB_API_KEY is unset."))).toBe(false);
  });
});

describe("withCreatorRetry", () => {
  it("returns on the first success", async () => {
    const work = vi.fn().mockResolvedValue("ok");
    await expect(withCreatorRetry(work, { attempts: 3, waitMs: 0 })).resolves.toBe("ok");
    expect(work).toHaveBeenCalledTimes(1);
  });

  it("retries a retryable failure and then succeeds", async () => {
    const work = vi.fn()
      .mockRejectedValueOnce(new Error("TikHub returned no videos."))
      .mockResolvedValueOnce("ok");
    await expect(withCreatorRetry(work, { attempts: 3, waitMs: 0 })).resolves.toBe("ok");
    expect(work).toHaveBeenCalledTimes(2);
  });

  it("stops after the last retryable failure", async () => {
    const work = vi.fn().mockRejectedValue(new Error("TikHub returned no videos."));
    await expect(withCreatorRetry(work, { attempts: 3, waitMs: 0 })).rejects.toThrow("TikHub returned no videos.");
    expect(work).toHaveBeenCalledTimes(3);
  });

  it("does not retry a permanent failure", async () => {
    const work = vi.fn().mockRejectedValue(Object.assign(new Error("TikTok user does not exist."), { status: 404 }));
    await expect(withCreatorRetry(work, { attempts: 3, waitMs: 0 })).rejects.toThrow("TikTok user does not exist.");
    expect(work).toHaveBeenCalledTimes(1);
  });
});
