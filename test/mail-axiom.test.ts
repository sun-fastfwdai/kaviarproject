import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

describe("mail axiom ingest", () => {
  beforeEach(() => {
    delete process.env.AXIOM_TOKEN;
    delete process.env.AXIOM_DATASET;
    delete process.env.AXIOM_URL;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
    delete process.env.AXIOM_TOKEN;
    delete process.env.AXIOM_DATASET;
    delete process.env.AXIOM_URL;
  });

  it("does nothing when the token is empty", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const { ingestMailAxiom } = await import("@/lib/mail/axiom");
    const { ingestAxiom } = await import("@/lib/axiom");
    await ingestMailAxiom([{ kind: "event", step: "send.ok", ok: true }]);
    await ingestAxiom([{ kind: "ready", ok: true }]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("posts mail events and swallows ingest failures", async () => {
    process.env.AXIOM_TOKEN = "xaat-test";
    process.env.AXIOM_DATASET = "kaviar-mail";
    const fetchMock = vi.fn(async () => new Response("nope", { status: 500 }));
    vi.stubGlobal("fetch", fetchMock);
    const { ingestMailAxiom } = await import("@/lib/mail/axiom");
    await expect(ingestMailAxiom([{ kind: "event", step: "send.failed", ok: false, detail: "timeout" }])).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain("/v1/datasets/kaviar-mail/ingest");
    expect(init.method).toBe("POST");
    const body = JSON.parse(String(init.body)) as { kind: string; step: string; ok: boolean }[];
    expect(body[0]).toMatchObject({ kind: "event", step: "send.failed", ok: false });
  });

  it("redacts email addresses before ingest", async () => {
    process.env.AXIOM_TOKEN = "xaat-test";
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ingested: 1 }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const { ingestMailAxiom } = await import("@/lib/mail/axiom");
    await ingestMailAxiom([{ kind: "event", step: "push.unknown_mailbox", ok: false, detail: "creator@brand.example" }]);
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const body = JSON.parse(String(init.body)) as { detail: string }[];
    expect(body[0].detail).toBe("[email]");
  });
});
