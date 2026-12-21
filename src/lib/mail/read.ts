import "server-only";

const THREADS = "https://gmail.googleapis.com/gmail/v1/users/me/threads";
const MESSAGES = "https://gmail.googleapis.com/gmail/v1/users/me/messages";

export type GmailLetter = {
  id: string;
  threadId: string;
  internalDate: Date;
  from: string | null;
  to: string | null;
  subject: string | null;
  rfcMessageId: string | null;
  bodyText: string;
  /** person: someone wrote it. bounce: the address is dead. refused: this one was turned away. delay: still trying. auto: an out-of-office. */
  kind: LetterKind;
  failed: string | null; // the address a bounce is about
};
export type LetterKind = "person" | "bounce" | "refused" | "delay" | "auto";

type Header = { name: string; value: string };
type Part = { mimeType?: string; headers?: Header[]; body?: { data?: string }; parts?: Part[] };

/** The cursor Gmail gave us is older than it keeps. Read the mailbox by time instead. */
export class GmailHistoryGapError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GmailHistoryGapError";
  }
}

/** This thread is not in the mailbox we asked. Another mailbox may own it. */
export class GmailNotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GmailNotFoundError";
  }
}

function header(headers: Header[] | undefined, name: string): string | null {
  return headers?.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value ?? null;
}

function address(value: string | null): string | null {
  if (!value) return null;
  const angle = value.match(/<([^>]+)>/);
  const raw = (angle ? angle[1] : value).trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+$/.test(raw) ? raw : null;
}

function decode(data: string): string {
  try {
    return Buffer.from(data.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
  } catch {
    return "";
  }
}

function stripHtml(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function plain(part: Part | undefined): string {
  if (!part) return "";
  const mime = part.mimeType?.toLowerCase() ?? "";
  if (mime === "text/plain" && part.body?.data) return decode(part.body.data).trim();
  if (mime === "text/html" && part.body?.data) return stripHtml(decode(part.body.data));
  const text = part.parts?.find((p) => p.mimeType?.toLowerCase() === "text/plain");
  if (text) {
    const found = plain(text);
    if (found) return found;
  }
  for (const child of part.parts ?? []) {
    const found = plain(child);
    if (found) return found;
  }
  return part.body?.data ? decode(part.body.data).trim() : "";
}

/** Mail nobody typed. Without this a bounce counts as a reply, and the agent answers it. */
export function letterKind(v: { from: string | null; subject: string | null; body: string; auto?: string | null; failed?: string | null; type?: string | null }): LetterKind {
  const subject = v.subject ?? "", text = `${subject}\n${v.body.slice(0, 4000)}`;
  const machine = /^(?:mailer-daemon|postmaster)@/i.test(v.from ?? "") || /report-type="?delivery-status/i.test(v.type ?? "") || Boolean(v.failed);
  if (machine) {
    if (/\(delay\)|\bdelayed\b|will (?:retry|keep trying|be retried)|still trying|temporar(?:y|ily)|\bstatus:\s*4\.\d/i.test(text) && !/\bstatus:\s*5\.\d|\(failure\)/i.test(text)) return "delay";
    // A full inbox or a refused message is not a dead address: only an address that does not exist stops mail for good.
    if (/\b5\.2\.2\b|over ?quota|mailbox (?:is )?full|\b5\.7\.\d+\b|blocked|spam|policy/i.test(text) && !/\b5\.1\.[0-3]\b|address not found|does(?: not|n['’]t) exist|user unknown|no such user/i.test(text)) return "refused";
    return "bounce";
  }
  if ((v.auto && !/^no$/i.test(v.auto.trim())) || /^\s*(?:automatic reply|auto(?:matic)?[ -]?(?:reply|response)|out of (?:the )?office|부재중)/i.test(subject)) return "auto";
  return "person";
}

function parseMessage(message: { id: string; threadId: string; internalDate?: string; payload?: Part }): GmailLetter {
  const ms = message.internalDate ? Number(message.internalDate) : Date.now(), head = message.payload?.headers;
  const from = address(header(head, "From")), subject = header(head, "Subject"), body = plain(message.payload).slice(0, 50_000);
  return {
    id: message.id,
    threadId: message.threadId,
    internalDate: new Date(Number.isFinite(ms) ? ms : Date.now()),
    from,
    to: address(header(head, "To")),
    subject,
    rfcMessageId: header(head, "Message-ID"),
    bodyText: body,
    kind: letterKind({ from, subject, body, auto: header(head, "Auto-Submitted") ?? header(head, "X-Autoreply"), failed: header(head, "X-Failed-Recipients"), type: header(head, "Content-Type") }),
    failed: address(header(head, "X-Failed-Recipients")),
  };
}

async function gmailGet(url: string, accessToken: string): Promise<Response> {
  return fetch(url, { headers: { authorization: `Bearer ${accessToken}` }, cache: "no-store" });
}

/** Every message on one Gmail thread, oldest first. */
export async function fetchGmailThread(accessToken: string, threadId: string): Promise<GmailLetter[]> {
  const res = await gmailGet(`${THREADS}/${encodeURIComponent(threadId)}?format=full`, accessToken);
  if (res.status === 404) throw new GmailNotFoundError(`Thread ${threadId} is not in this mailbox`);
  if (!res.ok) throw new Error(`Gmail thread fetch failed (${res.status}): ${(await res.text()).slice(0, 300)}`);
  const data = (await res.json()) as { messages?: { id: string; threadId: string; internalDate?: string; payload?: Part }[] };
  return (data.messages ?? []).map(parseMessage).sort((a, b) => a.internalDate.getTime() - b.internalDate.getTime());
}

/** Thread ids with any message after `since`. */
export async function listGmailThreadIdsSince(accessToken: string, since: Date): Promise<string[]> {
  const threadIds = new Set<string>();
  let pageToken: string | undefined;
  let pages = 0;
  do {
    const url = new URL(MESSAGES);
    url.searchParams.set("q", `after:${Math.max(0, Math.floor(since.getTime() / 1000))}`);
    url.searchParams.set("maxResults", "100");
    if (pageToken) url.searchParams.set("pageToken", pageToken);
    const res = await gmailGet(url.toString(), accessToken);
    if (!res.ok) throw new Error(`Gmail messages.list failed (${res.status}): ${(await res.text()).slice(0, 300)}`);
    const data = (await res.json()) as { messages?: { threadId?: string }[]; nextPageToken?: string };
    for (const message of data.messages ?? []) if (message.threadId) threadIds.add(message.threadId);
    pageToken = data.nextPageToken;
    pages += 1;
  } while (pageToken && pages < 20);
  return [...threadIds];
}

/** Mail this mailbox already sent to one address since a moment: how a send that was cut off is recognised instead of repeated. */
export async function findSentTo(accessToken: string, to: string, since: Date): Promise<string[]> {
  const url = new URL(MESSAGES);
  url.searchParams.set("q", `in:sent to:${to} after:${Math.max(0, Math.floor(since.getTime() / 1000))}`);
  url.searchParams.set("maxResults", "10");
  const res = await gmailGet(url.toString(), accessToken);
  if (!res.ok) throw new Error(`Gmail sent search failed (${res.status})`);
  const data = (await res.json()) as { messages?: { id?: string; threadId?: string }[] };
  return (data.messages ?? []).map((m) => m.threadId).filter((id): id is string => Boolean(id));
}

/** The thread holding one exact message, by its Message-ID, or null when this mailbox doesn't have it yet. */
export async function findByMessageId(accessToken: string, messageId: string): Promise<string | null> {
  const url = new URL(MESSAGES);
  url.searchParams.set("q", `rfc822msgid:${messageId.replace(/[<>]/g, "")}`);
  url.searchParams.set("includeSpamTrash", "true"); // a test email that landed in spam still arrived
  const res = await gmailGet(url.toString(), accessToken);
  if (!res.ok) throw new Error(`Gmail search failed (${res.status})`);
  const data = (await res.json()) as { messages?: { threadId?: string }[] };
  return data.messages?.[0]?.threadId ?? null;
}

/** Threads that gained a message since `startHistoryId`. A 404 means the cursor is too old. */
export async function listGmailHistory(accessToken: string, startHistoryId: string): Promise<{ threadIds: string[]; historyId: string }> {
  const threadIds = new Set<string>();
  let pageToken: string | undefined;
  let historyId = startHistoryId;
  let pages = 0;
  do {
    const url = new URL("https://gmail.googleapis.com/gmail/v1/users/me/history");
    url.searchParams.set("startHistoryId", startHistoryId);
    url.searchParams.set("historyTypes", "messageAdded");
    if (pageToken) url.searchParams.set("pageToken", pageToken);
    const res = await gmailGet(url.toString(), accessToken);
    if (res.status === 404) throw new GmailHistoryGapError(`historyId ${startHistoryId} is no longer valid`);
    if (!res.ok) throw new Error(`Gmail history list failed (${res.status}): ${(await res.text()).slice(0, 300)}`);
    const data = (await res.json()) as {
      history?: { messagesAdded?: { message?: { threadId?: string } }[] }[];
      historyId?: string;
      nextPageToken?: string;
    };
    if (data.historyId) historyId = data.historyId;
    for (const row of data.history ?? []) {
      for (const added of row.messagesAdded ?? []) if (added.message?.threadId) threadIds.add(added.message.threadId);
    }
    pageToken = data.nextPageToken;
    pages += 1;
  } while (pageToken && pages < 20);
  return { threadIds: [...threadIds], historyId };
}

/** Ask Gmail to push INBOX changes to our Pub/Sub topic. Watch lasts about seven days. */
export async function watchGmailMailbox(accessToken: string, topicName: string): Promise<{ historyId: string; expirationMs: number }> {
  const res = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/watch", {
    method: "POST",
    headers: { authorization: `Bearer ${accessToken}`, "content-type": "application/json" },
    body: JSON.stringify({ topicName, labelIds: ["INBOX"] }),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Gmail watch failed (${res.status}): ${(await res.text()).slice(0, 300)}`);
  const data = (await res.json()) as { historyId?: string; expiration?: string };
  if (!data.historyId || !data.expiration) throw new Error("Gmail watch response missing historyId or expiration");
  return { historyId: data.historyId, expirationMs: Number(data.expiration) };
}
