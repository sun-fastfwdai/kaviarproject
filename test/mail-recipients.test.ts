import { describe, expect, it } from "vitest";
import { assertSendableCreatorEmail, isAllowedTestCreatorEmail, testRecipientsOnly } from "@/lib/mail/testRecipients";

describe("test recipients", () => {
  it("allows owned plus-aliases only", () => {
    expect(isAllowedTestCreatorEmail("si.choi85@gmail.com")).toBe(true);
    expect(isAllowedTestCreatorEmail("sungiledev+sim-1@gmail.com")).toBe(true);
    expect(isAllowedTestCreatorEmail("sun@kaviarproject.com")).toBe(true);
    expect(isAllowedTestCreatorEmail("jlee+accepted-run@kaviarproject.com")).toBe(true);
    expect(isAllowedTestCreatorEmail("kris+maya@kaviarproject.com")).toBe(true);
    process.env.OUTREACH_TEST_EXTRA_RECIPIENTS = "me@example.org";
    expect(isAllowedTestCreatorEmail("me+maya@example.org")).toBe(true);
    expect(isAllowedTestCreatorEmail("someone@example.org")).toBe(false);
    delete process.env.OUTREACH_TEST_EXTRA_RECIPIENTS;
    expect(isAllowedTestCreatorEmail("creator@example.com")).toBe(false);
    expect(isAllowedTestCreatorEmail("other@kaviarproject.com")).toBe(false);
  });

  it("is off unless the env flag is 1", () => {
    const was = process.env.OUTREACH_TEST_RECIPIENTS_ONLY;
    try {
      delete process.env.OUTREACH_TEST_RECIPIENTS_ONLY;
      expect(testRecipientsOnly()).toBe(false);
      expect(() => assertSendableCreatorEmail("creator@example.com")).not.toThrow();
      process.env.OUTREACH_TEST_RECIPIENTS_ONLY = "1";
      expect(() => assertSendableCreatorEmail("creator@example.com")).toThrow(/refuses real creator/);
    } finally {
      if (was == null) delete process.env.OUTREACH_TEST_RECIPIENTS_ONLY;
      else process.env.OUTREACH_TEST_RECIPIENTS_ONLY = was;
    }
  });
});
