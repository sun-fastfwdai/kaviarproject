import { describe, expect, it } from "vitest";
import { clampStartBody, graphAction, graphMethod } from "@/lib/graph/paths";

describe("crawl control actions", () => {
  it("forwards status, start, stop, and the TikHub key", () => {
    expect(graphAction("status")).toBe("status");
    expect(graphAction("start")).toBe("start");
    expect(graphAction("stop")).toBe("stop");
    expect(graphAction("tikhub-key")).toBe("tikhub-key");
  });
  it("does not forward login or an unknown path", () => {
    expect(graphAction("login")).toBeNull();
    expect(graphAction("logout")).toBeNull();
    expect(graphAction("../status")).toBeNull();
  });
  it("keeps status on GET and the writes on POST", () => {
    expect(graphMethod("status", "GET")).toBe(true);
    expect(graphMethod("status", "POST")).toBe(false);
    expect(graphMethod("start", "POST")).toBe(true);
    expect(graphMethod("start", "GET")).toBe(false);
  });
  it("caps a crawl session at 5000 TikHub requests", () => {
    expect(JSON.parse(clampStartBody(JSON.stringify({ maxRequests: 9_000_000, continuous: false }))).maxRequests).toBe(5000);
    expect(JSON.parse(clampStartBody(JSON.stringify({ maxRequests: 0 }))).maxRequests).toBe(1);
    expect(JSON.parse(clampStartBody("not-json")).maxRequests).toBe(200);
  });
});
