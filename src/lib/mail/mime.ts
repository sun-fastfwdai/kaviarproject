import { randomBytes } from "node:crypto";

export interface GmailAttachment {
  filename: string;
  contentType: string;
  content: Buffer;
}

export interface SendGmailArgs {
  accessToken: string;
  from: string;
  fromName?: string;
  to: string;
  subject: string;
  text: string;
  html?: string;
  threadId?: string | null;
  inReplyTo?: string | null;
  references?: string[];
  messageId: string;
  /** Where a mail app's own Unsubscribe button posts. */
  stopUrl?: string;
  attachments?: GmailAttachment[];
}

export interface SendGmailResult {
  id: string;
  threadId: string;
}

function encodeHeaderWord(value: string): string {
  if (/^[\x00-\x7F]*$/.test(value)) return value;
  return `=?UTF-8?B?${Buffer.from(value, "utf8").toString("base64")}?=`;
}

function formatMailbox(email: string, displayName?: string): string {
  if (!displayName) return email;
  const encoded = encodeHeaderWord(displayName);
  const display = encoded !== displayName ? encoded : `"${displayName.replace(/"/g, '\\"')}"`;
  return `${display} <${email}>`;
}

function wrapBase64(base64: string): string {
  return base64.replace(/.{1,76}/g, "$&\r\n").trimEnd();
}

function base64Part(contentType: string, content: string): string {
  return [`Content-Type: ${contentType}; charset=UTF-8`, "Content-Transfer-Encoding: base64", "", wrapBase64(Buffer.from(content, "utf8").toString("base64"))].join("\r\n");
}

function attachmentPart(boundary: string, att: GmailAttachment): string {
  const name = encodeHeaderWord(att.filename);
  return [`--${boundary}`, `Content-Type: ${att.contentType}; name="${name}"`, `Content-Disposition: attachment; filename="${name}"`, "Content-Transfer-Encoding: base64", "", wrapBase64(att.content.toString("base64"))].join("\r\n");
}

function htmlBody(text: string): string {
  const escaped = text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const linked = escaped.replace(/https?:\/\/[^\s<]+/g, (url) => `<a href="${url}">${url}</a>`);
  return `<div style="font-family:sans-serif;font-size:14px;line-height:1.5">${linked.replace(/\n/g, "<br>")}</div>`;
}

/** base64url RFC 822. Text plus an HTML alternative, so links stay links. */
export function buildGmailRaw(args: SendGmailArgs): string {
  const headers = [
    `From: ${formatMailbox(args.from, args.fromName)}`,
    `To: ${args.to}`,
    `Subject: ${encodeHeaderWord(args.subject)}`,
    `Message-ID: ${args.messageId}`,
    "MIME-Version: 1.0",
  ];
  if (args.inReplyTo) headers.push(`In-Reply-To: ${args.inReplyTo}`);
  if (args.references?.length) headers.push(`References: ${args.references.join(" ")}`);
  if (args.stopUrl) headers.push(`List-Unsubscribe: <${args.stopUrl}>`, "List-Unsubscribe-Post: List-Unsubscribe=One-Click");
  const alt = `kaviar_alt_${randomBytes(8).toString("hex")}`;
  const html = args.html ?? htmlBody(args.text);
  const alternative = [`--${alt}`, base64Part("text/plain", args.text), `--${alt}`, base64Part("text/html", html), `--${alt}--`].join("\r\n");
  const files = args.attachments ?? [];
  let message: string;
  if (files.length) {
    const mixed = `kaviar_mixed_${randomBytes(8).toString("hex")}`;
    headers.push(`Content-Type: multipart/mixed; boundary="${mixed}"`);
    const parts = files.map((file) => attachmentPart(mixed, file)).join("\r\n");
    message = `${headers.join("\r\n")}\r\n\r\n--${mixed}\r\nContent-Type: multipart/alternative; boundary="${alt}"\r\n\r\n${alternative}\r\n${parts}\r\n--${mixed}--`;
  } else {
    headers.push(`Content-Type: multipart/alternative; boundary="${alt}"`);
    message = `${headers.join("\r\n")}\r\n\r\n${alternative}`;
  }
  return Buffer.from(message, "utf8").toString("base64url");
}

export function newMessageId(): string {
  return `<${randomBytes(12).toString("hex")}@kaviar>`;
}

/** Remove a leading chain of "Re:" so a follow-up does not become "Re: Re:". */
export function stripRe(subject: string): string {
  return subject.replace(/^(\s*re:\s*)+/i, "").trim();
}

/** No clear answer came back, so Gmail may have taken it. The mailbox's Sent mail settles it; it is never just sent again. */
export class UnsureSendError extends Error {}

export async function postGmail(args: SendGmailArgs): Promise<SendGmailResult> {
  const payload: { raw: string; threadId?: string } = { raw: buildGmailRaw(args) };
  if (args.threadId) payload.threadId = args.threadId;
  try {
    const res = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
      method: "POST",
      headers: { authorization: `Bearer ${args.accessToken}`, "content-type": "application/json" },
      body: JSON.stringify(payload),
      cache: "no-store",
    });
    if (res.ok) return (await res.json()) as SendGmailResult;
    const said = `Gmail send failed (${res.status}): ${await res.text()}`;
    throw res.status >= 500 ? new UnsureSendError(said) : new RefusedSend(said);
  } catch (e) {
    if (e instanceof RefusedSend || e instanceof UnsureSendError) throw e;
    throw new UnsureSendError((e as Error).message);
  }
}

class RefusedSend extends Error {}

export function isGmailRateLimit(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /quota exceeded|rateLimitExceeded|userRateLimitExceeded|queries per minute|too many requests/i.test(message);
}

/** This Google account can sign in, but Gmail itself is not available to send. */
export function isGmailMailDisabled(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /mail service not enabled/i.test(message);
}
