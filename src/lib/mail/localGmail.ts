import "server-only";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { GmailHistoryGapError, GmailNotFoundError, type GmailLetter } from "./read";
import type { SendGmailArgs, SendGmailResult } from "./mime";

/**
 * A mailbox on disk, standing in for Gmail while LOCAL_INFRA=1.
 * Next reloads wipe module memory, so the file is what lets a reply arrive later.
 */

interface StoredMessage {
  id: string;
  threadId: string;
  historyId: number;
  internalDate: string;
  from: string;
  to: string;
  subject: string;
  rfcMessageId: string;
  bodyText: string;
  html?: string;
}

interface StoredThread {
  id: string;
  mailbox: string;
  creator: string;
  subject: string;
  messages: StoredMessage[];
}

interface Store {
  historyId: number;
  counter: number;
  threads: Record<string, StoredThread>;
}

const EMPTY: Store = { historyId: 1, counter: 0, threads: {} };

function databaseName(): string {
  try {
    return new URL(process.env.DATABASE_URL ?? "postgres://localhost:5432/kaviar").pathname.replace(/^\//, "") || "kaviar";
  } catch {
    return "kaviar";
  }
}

function storeDir(): string {
  if (process.env.LOCAL_MAIL_DIR?.trim()) return process.env.LOCAL_MAIL_DIR.trim();
  const name = databaseName().replace(/[^a-zA-Z0-9_-]/g, "_");
  return join(process.cwd(), ".local", "mail", name);
}

function storePath(): string {
  return join(storeDir(), "store.json");
}

function read(): Store {
  const path = storePath();
  if (!existsSync(path)) return structuredClone(EMPTY);
  try {
    return JSON.parse(readFileSync(path, "utf8")) as Store;
  } catch {
    return structuredClone(EMPTY);
  }
}

function write(store: Store): void {
  const dir = storeDir();
  mkdirSync(dir, { recursive: true });
  const tmp = join(dir, `store.json.${process.pid}.tmp`);
  writeFileSync(tmp, JSON.stringify(store, null, 2));
  renameSync(tmp, storePath());
}

function toLetter(message: StoredMessage): GmailLetter {
  return {
    id: message.id,
    threadId: message.threadId,
    internalDate: new Date(message.internalDate),
    from: message.from,
    to: message.to,
    subject: message.subject,
    rfcMessageId: message.rfcMessageId,
    bodyText: message.bodyText,
    kind: "person",
    failed: null,
  };
}

function append(store: Store, thread: StoredThread, fields: { from: string; to: string; subject: string; bodyText: string; rfcMessageId: string; html?: string }): StoredMessage {
  store.counter += 1;
  store.historyId += 1;
  const message: StoredMessage = {
    id: `local-msg-${randomBytes(8).toString("hex")}`,
    threadId: thread.id,
    historyId: store.historyId,
    internalDate: new Date().toISOString(),
    ...fields,
  };
  thread.messages.push(message);
  return message;
}

export async function localSend(args: SendGmailArgs): Promise<SendGmailResult> {
  const store = read();
  let thread = args.threadId ? store.threads[args.threadId] : undefined;
  if (!thread) {
    store.counter += 1;
    thread = {
      id: `local-thread-${randomBytes(8).toString("hex")}`,
      mailbox: args.from,
      creator: args.to,
      subject: args.subject,
      messages: [],
    };
    store.threads[thread.id] = thread;
  }
  const message = append(store, thread, {
    from: args.from,
    to: args.to,
    subject: args.subject,
    bodyText: args.text,
    rfcMessageId: args.messageId,
    ...(args.html ? { html: args.html } : {}),
  });
  write(store);
  return { id: message.id, threadId: thread.id };
}

export async function localFetchThread(_accessToken: string, threadId: string): Promise<GmailLetter[]> {
  const thread = read().threads[threadId];
  if (!thread) throw new GmailNotFoundError(`Thread ${threadId} is not in this mailbox`);
  return thread.messages.map(toLetter);
}

export async function localListThreadIdsSince(_accessToken: string, since: Date): Promise<string[]> {
  return Object.values(read().threads)
    .filter((thread) => thread.messages.some((m) => new Date(m.internalDate).getTime() >= since.getTime()))
    .map((thread) => thread.id);
}

export async function localListHistory(_accessToken: string, startHistoryId: string): Promise<{ threadIds: string[]; historyId: string }> {
  const store = read();
  const start = Number(startHistoryId);
  if (!Number.isInteger(start) || start < 1 || start > store.historyId) {
    throw new GmailHistoryGapError(`historyId ${startHistoryId} is no longer valid`);
  }
  const threadIds = Object.values(store.threads)
    .filter((thread) => thread.messages.some((m) => m.historyId > start))
    .map((thread) => thread.id);
  return { threadIds, historyId: String(store.historyId) };
}

export async function localWatch(): Promise<{ historyId: string; expirationMs: number }> {
  return { historyId: String(read().historyId), expirationMs: Date.now() + 7 * 24 * 60 * 60 * 1000 };
}

export interface LocalThreadSummary {
  threadId: string;
  mailbox: string;
  creator: string;
  subject: string;
  messages: number;
  lastFrom: string;
  lastBody: string;
}

export function listLocalThreads(): LocalThreadSummary[] {
  return Object.values(read().threads).map((thread) => {
    const last = thread.messages.at(-1);
    return {
      threadId: thread.id,
      mailbox: thread.mailbox,
      creator: thread.creator,
      subject: thread.subject,
      messages: thread.messages.length,
      lastFrom: last?.from ?? "",
      lastBody: (last?.bodyText ?? "").slice(0, 120),
    };
  });
}

export function appendLocalReply(threadId: string, text: string): { mailbox: string; historyId: string; messageId: string } {
  const store = read();
  const thread = store.threads[threadId];
  if (!thread) throw new Error(`No local thread ${threadId}`);
  const subject = thread.subject.startsWith("Re: ") ? thread.subject : `Re: ${thread.subject}`;
  const message = append(store, thread, {
    from: thread.creator,
    to: thread.mailbox,
    subject,
    bodyText: text,
    rfcMessageId: `<local-reply-${store.counter + 1}@local.gmail>`,
  });
  write(store);
  return { mailbox: thread.mailbox, historyId: String(message.historyId), messageId: message.id };
}

export function resetLocalMail(): void {
  write(structuredClone(EMPTY));
}

/** Every email this machine would have sent, newest first: Gmail outreach from the local mailboxes, and the app's own emails. */
export type LocalOutboxItem = { id: string; at: string; via: "gmail" | "app"; from: string; to: string; subject: string; text: string; html: string | null; thread?: string; sent?: boolean };

const outboxPath = () => join(storeDir(), "outbox.json");

/** With local infra on, the app's own emails (sign-in codes, briefs, invites) are kept here instead of sent. */
export function captureLocalMail(m: { to: string | string[]; subject: string; text: string; html?: string | null; from?: string }): { id: string } {
  mkdirSync(storeDir(), { recursive: true });
  const items: LocalOutboxItem[] = existsSync(outboxPath()) ? JSON.parse(readFileSync(outboxPath(), "utf8")) : [];
  const id = `local-mail-${randomBytes(8).toString("hex")}`;
  items.push({ id, at: new Date().toISOString(), via: "app", from: m.from ?? "Kaviar", to: Array.isArray(m.to) ? m.to.join(", ") : m.to, subject: m.subject, text: m.text, html: m.html ?? null });
  writeFileSync(outboxPath(), JSON.stringify(items.slice(-200), null, 2));
  return { id };
}

export function localOutbox(): LocalOutboxItem[] {
  const app: LocalOutboxItem[] = existsSync(outboxPath()) ? JSON.parse(readFileSync(outboxPath(), "utf8")) : [];
  const gmail: LocalOutboxItem[] = Object.values(read().threads).flatMap((t) => t.messages.map((m) => ({
    id: m.id, at: m.internalDate, via: "gmail" as const, from: m.from, to: m.to, subject: m.subject, text: m.bodyText, html: m.html ?? null,
    thread: t.id, sent: m.from.toLowerCase().includes(t.mailbox.toLowerCase()),
  })));
  return [...app, ...gmail].sort((a, b) => b.at.localeCompare(a.at));
}
