import { SEND_QUIET_DAYS } from "./constants";

/** Cold mail one address may send in a day. Matches the mail pool cap. */
export const MAILBOX_DAILY_CAP = 50;

/**
 * Cold mails this brand can send in one day.
 *
 * The brand's daily setting is shared across every mailbox assigned to it.
 * Each assigned mailbox can also send at most {@link MAILBOX_DAILY_CAP}.
 * None connected means nothing goes out.
 */
export function brandDailySends(mailboxes: number, dailySendLimit: number): number {
  const boxes = Math.max(0, Math.floor(mailboxes));
  if (boxes === 0) return 0;
  const brandLimit = Math.max(0, Math.floor(dailySendLimit));
  return Math.min(brandLimit, boxes * MAILBOX_DAILY_CAP);
}

/** Days email can go out: the campaign window minus the last three weeks. */
export function sendDaysFor(windowDays: number): number {
  const span = Number.isFinite(windowDays) ? Math.floor(windowDays) : 0;
  return Math.max(0, span - SEND_QUIET_DAYS);
}
