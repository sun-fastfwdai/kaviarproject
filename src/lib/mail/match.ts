/** A letter reduced to the addresses we match on. */
export type MailLetter = { from: string | null; to: string | null };

export type KnownThread = { gmailThreadId: string; campaignInfluencerId: string };
export type Recipient = { campaignInfluencerId: string; email: string };
export type ThreadMatch = { campaignInfluencerId: string; matchedBy: "threadId" | "address" } | null;

/** The address inside a From or To header. */
export function parseMailboxAddress(headerValue: string | null | undefined): string | null {
  if (!headerValue) return null;
  const angle = headerValue.match(/<([^>]+)>/);
  const raw = (angle ? angle[1] : headerValue).trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+$/.test(raw) ? raw : null;
}

/** Our own addresses, so a second mailbox of ours is never treated as the creator. */
export function ourAddressSet(emails: Iterable<string>): ReadonlySet<string> {
  const set = new Set<string>();
  for (const email of emails) {
    const parsed = parseMailboxAddress(email) ?? email.trim().toLowerCase();
    if (parsed) set.add(parsed);
  }
  return set;
}

/**
 * Which creator a Gmail thread belongs to.
 * A thread we already stored wins, even if they replied from a new address.
 * Otherwise the From, then the To, has to be a creator on the campaign.
 */
export function matchThreadToCreator(
  gmailThreadId: string,
  messages: MailLetter[],
  knownThreads: KnownThread[],
  recipients: Recipient[],
  ourAddresses: ReadonlySet<string>,
): ThreadMatch {
  const byThread = knownThreads.find((t) => t.gmailThreadId === gmailThreadId);
  if (byThread) return { campaignInfluencerId: byThread.campaignInfluencerId, matchedBy: "threadId" };

  const recipientByEmail = new Map(recipients.map((r) => [r.email.toLowerCase(), r.campaignInfluencerId]));
  for (const message of messages) {
    for (const raw of [message.from, message.to]) {
      const addr = parseMailboxAddress(raw)?.toLowerCase();
      if (!addr || ourAddresses.has(addr)) continue;
      const campaignInfluencerId = recipientByEmail.get(addr);
      if (campaignInfluencerId) return { campaignInfluencerId, matchedBy: "address" };
    }
  }
  return null;
}
