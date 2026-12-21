import "server-only";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { db, schema } from "../db";
import { ask } from "../ai/client";
import { getIdentity } from "../brand/identity";
import { layout } from "../mail/layout";
import { sendMail } from "../mail/resend";
import { read, write } from "../seo/run";
import type { SupportBox, SupportMessage, SupportThread } from "./types";

export type { SupportBox, SupportMessage, SupportThread };

const KEY = "customer-service";
const MAX_THREADS = 40;
const MAX_MESSAGES = 30;

const blank = (): SupportBox => ({ auto: true, threads: [] });

function cleanMessage(v: Partial<SupportMessage> | null | undefined): SupportMessage | null {
  const body = String(v?.body ?? "").replace(/\s+/g, " ").trim().slice(0, 4000);
  if (!body) return null;
  const dir = v?.dir === "out" ? "out" : "in";
  const by = v?.by === "ai" || v?.by === "team" ? v.by : "customer";
  return { id: String(v?.id || crypto.randomUUID()), dir, body, at: String(v?.at || new Date().toISOString()), by: dir === "in" ? "customer" : by };
}

function cleanThread(v: Partial<SupportThread> | null | undefined): SupportThread | null {
  const email = String(v?.email ?? "").trim().toLowerCase().slice(0, 200);
  if (!email.includes("@")) return null;
  const messages = (Array.isArray(v?.messages) ? v.messages : []).map(cleanMessage).filter((m): m is SupportMessage => Boolean(m)).slice(-MAX_MESSAGES);
  if (!messages.length) return null;
  const status = v?.status === "closed" ? "closed" : messages.at(-1)?.dir === "out" ? "answered" : "open";
  return {
    id: String(v?.id || crypto.randomUUID()),
    email,
    name: String(v?.name ?? "").replace(/\s+/g, " ").trim().slice(0, 80) || email,
    subject: String(v?.subject ?? "").replace(/\s+/g, " ").trim().slice(0, 160) || "Customer email",
    status,
    messages,
  };
}

export async function supportBox(brandId: string): Promise<SupportBox> {
  const was = await read<Partial<SupportBox>>(brandId, KEY).catch(() => null);
  const threads = (Array.isArray(was?.threads) ? was.threads : []).map(cleanThread).filter((t): t is SupportThread => Boolean(t)).slice(0, MAX_THREADS);
  return { auto: was?.auto !== false, threads };
}

async function keep(brandId: string, box: SupportBox): Promise<SupportBox> {
  const next = { auto: box.auto, threads: box.threads.slice(0, MAX_THREADS) };
  await write(brandId, KEY, next as unknown as Record<string, unknown>);
  return next;
}

async function brandVoice(brandId: string): Promise<{ name: string; what: string; category: string }> {
  const [[b], identity] = await Promise.all([
    db.select({ name: schema.brands.name, category: schema.brands.category }).from(schema.brands).where(eq(schema.brands.id, brandId)).limit(1),
    getIdentity(brandId).catch(() => null),
  ]);
  return { name: b?.name ?? "the brand", what: identity?.what ?? "", category: identity?.category || b?.category || "" };
}

const Reply = z.object({ reply: z.string() });

/** A reply in the brand's voice. Uses only the thread and the brand facts. */
export async function draftReply(brandId: string, thread: SupportThread): Promise<{ reply: string } | { error: string }> {
  const voice = await brandVoice(brandId);
  const out = await ask("remy", {
    system: `You are customer service for ${voice.name}. Reply to the customer's latest email. Be short, specific, and calm. Use only the brand facts and the thread. Do not invent orders, refunds, tracking numbers, or policies. If the facts are not enough, say a person on the team will follow up. No slogans.`,
    content: JSON.stringify({
      brand: voice.name,
      about: voice.what,
      category: voice.category,
      subject: thread.subject,
      messages: thread.messages.slice(-8).map((m) => ({ from: m.by, text: m.body })),
    }),
    schema: Reply,
    maxTokens: 700,
  });
  const reply = out?.reply.replace(/\s+/g, " ").trim().slice(0, 2000) ?? "";
  if (!reply) return { error: "A reply couldn’t be written right now." };
  return { reply };
}

async function deliver(brandName: string, thread: SupportThread, reply: string, by: "ai" | "team"): Promise<{ thread: SupportThread } | { error: string }> {
  const subject = thread.subject.toLowerCase().startsWith("re:") ? thread.subject : `Re: ${thread.subject}`;
  const sent = await sendMail({
    to: thread.email,
    subject,
    ...layout({ from: brandName, lines: [reply], foot: `${brandName} · Customer service` }),
  });
  if (!sent) return { error: "Email isn’t connected, so the reply was not sent." };
  if ("error" in sent) return { error: "The reply didn’t send. Try again." };
  const message: SupportMessage = { id: crypto.randomUUID(), dir: "out", body: reply, at: new Date().toISOString(), by };
  const next: SupportThread = { ...thread, status: "answered", messages: [...thread.messages, message].slice(-MAX_MESSAGES) };
  return { thread: next };
}

/** Store a customer email. When AI answers is on, reply and send it. */
export async function receiveCustomerMail(brandId: string, inbound: { email: string; name?: string; subject?: string; body: string }): Promise<{ thread: SupportThread; sent: boolean; error?: string }> {
  const box = await supportBox(brandId);
  const email = inbound.email.trim().toLowerCase();
  const subject = (inbound.subject ?? "").replace(/\s+/g, " ").trim().slice(0, 160) || "Customer email";
  const body = inbound.body.replace(/\s+/g, " ").trim().slice(0, 4000);
  if (!email.includes("@") || !body) return { thread: box.threads[0] ?? { id: "", email, name: email, subject, status: "open", messages: [] }, sent: false, error: "The email needs an address and a message." };
  const key = `${email}|${subject.toLowerCase()}`;
  const found = box.threads.find((t) => t.status !== "closed" && `${t.email}|${t.subject.toLowerCase()}` === key);
  const message: SupportMessage = { id: crypto.randomUUID(), dir: "in", body, at: new Date().toISOString(), by: "customer" };
  let thread: SupportThread = found
    ? { ...found, name: inbound.name?.trim() || found.name, status: "open", messages: [...found.messages, message].slice(-MAX_MESSAGES) }
    : { id: crypto.randomUUID(), email, name: inbound.name?.trim() || email, subject, status: "open", messages: [message] };
  let sent = false;
  let error: string | undefined;
  if (box.auto) {
    const draft = await draftReply(brandId, thread);
    if ("error" in draft) error = draft.error;
    else {
      const voice = await brandVoice(brandId);
      const out = await deliver(voice.name, thread, draft.reply, "ai");
      if ("error" in out) error = out.error;
      else { thread = out.thread; sent = true; }
    }
  }
  const threads = [thread, ...box.threads.filter((t) => t.id !== thread.id)].slice(0, MAX_THREADS);
  await keep(brandId, { auto: box.auto, threads });
  return { thread, sent, ...(error ? { error } : {}) };
}

export async function setSupportAuto(brandId: string, auto: boolean): Promise<SupportBox> {
  const box = await supportBox(brandId);
  return keep(brandId, { ...box, auto });
}

export async function sendSupportReply(brandId: string, threadId: string, reply: string, by: "ai" | "team"): Promise<{ thread: SupportThread } | { error: string }> {
  const box = await supportBox(brandId);
  const thread = box.threads.find((t) => t.id === threadId);
  if (!thread || thread.status === "closed") return { error: "That conversation isn’t open." };
  const text = reply.replace(/\s+/g, " ").trim().slice(0, 2000);
  if (!text) return { error: "Write a reply first." };
  const voice = await brandVoice(brandId);
  const out = await deliver(voice.name, thread, text, by);
  if ("error" in out) return out;
  const threads = box.threads.map((t) => (t.id === thread.id ? out.thread : t));
  await keep(brandId, { ...box, threads });
  return { thread: out.thread };
}

export async function closeSupportThread(brandId: string, threadId: string): Promise<SupportBox> {
  const box = await supportBox(brandId);
  return keep(brandId, { ...box, threads: box.threads.map((t) => (t.id === threadId ? { ...t, status: "closed" } : t)) });
}
