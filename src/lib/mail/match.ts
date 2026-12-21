/** A letter reduced to the addresses we match on. `failed` is the address a bounce is about. */
export type MailLetter = { from: string | null; to: string | null; failed?: string | null };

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
 * Our addresses, seen from one mailbox. An address we wrote to as a creator is that creator here, even when it is also one of our own
 * mailboxes: that is how two of our mailboxes can play both sides of a test.
 */
export function oursFrom(mailbox: string, all: ReadonlySet<string>, recipients: Iterable<string>): ReadonlySet<string> {
  const set = new Set(all), self = mailbox.trim().toLowerCase();
  // Mail to "name+anything@" lands in "name@", and is answered from there.
  for (const r of recipients) { const to = r.trim().toLowerCase(); set.delete(to); set.delete(to.replace(/\+[^@]*@/, "@")); }
  set.add(self);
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
    for (const raw of [message.from, message.to, message.failed ?? null]) {
      const addr = parseMailboxAddress(raw)?.toLowerCase();
      if (!addr || ourAddresses.has(addr)) continue;
      const campaignInfluencerId = recipientByEmail.get(addr);
      if (campaignInfluencerId) return { campaignInfluencerId, matchedBy: "address" };
    }
  }
  return null;
}
