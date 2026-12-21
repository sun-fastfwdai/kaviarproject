import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mailEnv } from "./mail-fixture";

mailEnv();

const ADDED = ["CRON_SECRET", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GMAIL_PUSH_SECRET", "GMAIL_PUBSUB_TOPIC", "RESEND_API_KEY"] as const;

describe("system ready", () => {
  const previous = new Map<string, string | undefined>();

  beforeAll(() => {
    const fill: Record<(typeof ADDED)[number], string> = {
      CRON_SECRET: "test-cron-secret",
      GOOGLE_CLIENT_ID: "client",
      GOOGLE_CLIENT_SECRET: "secret",
      GMAIL_PUSH_SECRET: "push",
      GMAIL_PUBSUB_TOPIC: "projects/test/topics/gmail",
      RESEND_API_KEY: "re_test",
    };
    for (const name of ADDED) {
      previous.set(name, process.env[name]);
      process.env[name] ??= fill[name];
    }
  });

  afterAll(() => {
    for (const name of ADDED) {
      const value = previous.get(name);
      if (value == null) delete process.env[name];
      else process.env[name] = value;
    }
  });

  it("reports database reachability and names any missing dependency", async () => {
    const { systemReady } = await import("@/lib/ready");
    const report = await systemReady();
    expect(report.checks.some((check) => check.key === "database" && check.ok)).toBe(true);
    expect(report.checks.map((check) => check.key)).toEqual(expect.arrayContaining([
      "database", "mailboxes", "mail_cron", "watch_cron", "cron_secret", "google", "gmail_push", "gmail_watch", "resend", "axiom",
    ]));
    expect(report.ok).toBe(report.checks.every((check) => check.ok));
  });
});
