/**
 * Inboxes we own for live outreach tests. Real creator addresses must never
 * be the To of a test send.
 *
 * Allowed:
 *   si.choi85@gmail.com / si.choi85+alias@gmail.com
 *   sungiledev@gmail.com / sungiledev+alias@gmail.com
 */
const TEST_CREATOR_EMAIL = /^(si\.choi85|sungiledev)(\+[a-z0-9._-]+)?@gmail\.com$/i;

export function isAllowedTestCreatorEmail(email: string): boolean {
  return TEST_CREATOR_EMAIL.test(email.trim());
}

export function testRecipientsOnly(): boolean {
  return (process.env.OUTREACH_TEST_RECIPIENTS_ONLY ?? "").trim() === "1";
}

/** In test mode, refuse anything that is not a mailbox we own. */
export function assertSendableCreatorEmail(email: string, testMode = testRecipientsOnly()): void {
  if (!testMode) return;
  if (isAllowedTestCreatorEmail(email)) return;
  throw new Error("Test mode refuses real creator inboxes — use si.choi85+ or sungiledev+ only");
}
