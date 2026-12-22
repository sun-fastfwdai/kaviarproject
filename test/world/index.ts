/**
 * The outreach system with nothing real around it: a database made for one test file, and Gmail, the email service and Claude answered
 * at the fetch layer. Everything above that (routes, queue, agent, board, form) is the code that runs in production.
 */
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { Client } from "pg";
import { vi } from "vitest";
import type { BriefBody } from "@/lib/creators/types";
import { FakeGmail, type Notice } from "./google";

const BASE = process.env.DATABASE_URL_TEST ?? "postgres://localhost:5432/kaviar_test";
export const CRON = "cron-secret-for-tests", PUSH = "push-secret-for-tests", APP = "https://kaviar.example", HOOK = `whsec_${Buffer.from("resend-secret-for-tests").toString("base64")}`;

const BODY: BriefBody = { product: { name: "Jelly mist", image: null }, goal: "Sales", angle: "Texture first", hooks: ["Look at this texture"], shots: [], dos: [], donts: [], deliverables: [{ label: "Video", seconds: 20, ratio: "9:16" } as BriefBody["deliverables"][number]], raw: false, caption: "" };

async function database(name: string): Promise<string> {
  const url = new URL(BASE);
  if (!["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) throw new Error("These tests make and drop a database. They only run against one on this computer.");
  const admin = new URL(url);
  admin.pathname = "/postgres";
  const c = new Client({ connectionString: admin.toString() });
  await c.connect();
  await c.query(`drop database if exists "${name}" with (force)`);
  await c.query(`create database "${name}"`);
  await c.end();
  url.pathname = `/${name}`;
  return url.toString();
}

export type Mail = { to: string[]; subject: string; text: string; html: string; key: string | null; id: string };
export class FakeResend {
  sent: Mail[] = [];
  down = false;
  to = (email: string) => this.sent.filter((m) => m.to.includes(email));
  handle(url: URL, init: RequestInit): Response | null {
    if (url.hostname !== "api.resend.com") return null;
    if (this.down) return Response.json({ message: "Service unavailable" }, { status: 503 });
    const b = JSON.parse(String(init.body)) as { to: string[]; subject: string; text: string; html: string }, key = new Headers(init.headers).get("idempotency-key");
    const before = key ? this.sent.find((m) => m.key === key) : undefined;
    if (before) return Response.json({ id: before.id });
    const m = { ...b, key, id: `re_${this.sent.length + 1}` };
    this.sent.push(m);
    return Response.json({ id: m.id });
  }
}

/** Claude, playing two parts: the planner that names who to write to, and the writer that returns a subject and a body. */
export class FakeClaude {
  planned: string[] = [];
  written: string[] = [];
  down = false;
  write: (prompt: string) => { subject: string; body: string } = (p) => {
    const brand = p.match(/^Brand: (.*)$/m)?.[1] ?? "", first = p.includes("No messages yet.");
    return { subject: first ? `${brand} would love to send you something` : "Thanks for writing back", body: first ? `Hi,\n\nWe're ${brand}. Would you like to take part?\n\n${brand}` : `Hi,\n\nHere is what you need. Sign up below.\n\n${brand}` };
  };
  /** Extra tool calls a planner that misbehaves might make. */
  mischief: { name: string; input: Record<string, unknown> }[] = [];
  handle(url: URL, init: RequestInit): Response | null {
    if (url.hostname !== "api.anthropic.com") return null;
    if (this.down) return Response.json({ type: "error", error: { type: "invalid_request_error", message: "down" } }, { status: 400 });
    const b = JSON.parse(String(init.body)) as { model: string; tools?: unknown[]; messages: { role: string; content: unknown }[] }, said = b.messages[0].content;
    const prompt = typeof said === "string" ? said : JSON.stringify(said);
    const reply = (content: unknown[], stop: string) => Response.json({ id: "msg_1", type: "message", role: "assistant", model: b.model, content, stop_reason: stop, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } });
    if (!b.tools?.length) { this.written.push(prompt); return reply([{ type: "text", text: JSON.stringify(this.write(prompt)) }], "end_turn"); }
    if (b.messages.length > 1) return reply([{ type: "text", text: "Done." }], "end_turn");
    this.planned.push(prompt);
    const who = [...prompt.matchAll(/^- ([0-9a-f-]{36}) /gm)].map((m) => m[1]);
    return reply([...who.map((ci, i) => ({ type: "tool_use", id: `tu_${i}`, name: "create_draft", input: { creator: ci, instruction: "Answer what they wrote, warmly and briefly." } })), ...this.mischief.map((m, i) => ({ type: "tool_use", id: `mx_${i}`, ...m }))], "tool_use");
  }
}

export async function startWorld(name: string) {
  const url = await database(`kaviar_${name}_test`);
  Object.assign(process.env, {
    DATABASE_URL: url, SESSION_SECRET: "a-session-secret-for-tests-only-0123456789", TOKEN_ENCRYPTION_KEY: randomBytes(32).toString("base64"), APP_URL: APP, CRON_SECRET: CRON, GMAIL_PUSH_SECRET: PUSH,
    GMAIL_PUBSUB_TOPIC: "projects/test/topics/gmail", GOOGLE_CLIENT_ID: "client", GOOGLE_CLIENT_SECRET: "client-secret", RESEND_API_KEY: "re_test", RESEND_WEBHOOK_SECRET: HOOK, ANTHROPIC_API_KEY: "sk-ant-test", OUTREACH_POSTAL_ADDRESS: "1 Test Street, New York, NY 10001",
  });
  execFileSync("npx", ["tsx", "--conditions=react-server", "scripts/migrate.ts"], { env: { ...process.env, DATABASE_URL: url }, stdio: "pipe" });
  const gmail = new FakeGmail(), resend = new FakeResend(), claude = new FakeClaude();
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const req = input instanceof Request ? input : null, at = new URL(req ? req.url : String(input)), with_ = req ? { ...init, headers: req.headers, body: await req.text() } : init;
    const res = await gmail.handle(at, with_) ?? resend.handle(at, with_) ?? claude.handle(at, with_);
    if (!res) throw new Error(`a test tried to reach ${at.hostname}`);
    return res;
  }));

  const { db, schema } = await import("@/lib/db");
  const { encrypt } = await import("@/lib/crypto");
  const kay = await import("@/lib/creators/kay"), workflow = await import("@/lib/creators/workflow"), { confirmCampaignBrief } = await import("@/lib/creators/form"), { saveCampaignAgreements } = await import("@/lib/creators/agreements");
  const push = await import("@/app/api/mail/gmail-push/route"), mailCron = await import("@/app/api/cron/mail/route"), dayCron = await import("@/app/api/cron/campaign-tick/route"), watchCron = await import("@/app/api/cron/mail-watch/route");
  const [member] = await db.insert(schema.members).values({ email: "team@kaviar.example", name: "Team", role: "owner", approvedAt: new Date() }).returning();

  let n = 0;
  const w = {
    db, schema, gmail, resend, claude, member, kay, workflow,
    /** A brand, ready to write: as many first emails at once as a test needs. */
    async brand(name = "Lumi", v: Partial<typeof schema.brands.$inferInsert> = {}) {
      const [b] = await db.insert(schema.brands).values({ slug: `${name.toLowerCase()}-${++n}`, name, timezone: "UTC", dailySendLimit: 500, sendsPerBurst: 500, ...v }).returning();
      return b;
    },
    async mailbox(email: string, brandIds: string[], v: Partial<typeof schema.emailConnections.$inferInsert> = {}) {
      gmail.mailbox(email);
      const { GMAIL_SCOPE } = await import("@/lib/mail/gmail");
      const [c] = await db.insert(schema.emailConnections).values({ email: email.toLowerCase(), accessToken: encrypt(gmail.token(email)), refreshToken: encrypt(`1//${email.toLowerCase()}`), expiresAt: new Date(Date.now() + 36e5), scope: GMAIL_SCOPE, status: "connected", gmailHistoryId: String(gmail.mailbox(email).history), gmailWatchExpiresAt: new Date(Date.now() + 6 * 864e5), ...v }).returning();
      if (brandIds.length) await db.insert(schema.brandOutreachMailboxes).values(brandIds.map((brandId) => ({ brandId, emailConnectionId: c.id })));
      return c;
    },
    /** A campaign taken through the same steps the screens use: brief, agreements, creator brief, creators, live. */
    async campaign(brand: { id: string; name: string }, v: { name?: string; offer?: "gifted" | "paid"; fee?: number | null; people?: { handle: string; name?: string; email: string | null }[]; live?: boolean } = {}) {
      const offer = v.offer ?? "gifted", name = v.name ?? `Launch ${++n}`;
      const id = await kay.createKayCampaign(brand.id, member.id, { name, product: "Jelly mist", goal: "videos", budget: 2000, weeks: 4, offer, fee: v.fee ?? null });
      const people: Record<string, string> = {};
      for (const p of v.people ?? []) {
        const [i] = await db.insert(schema.influencers).values({ handle: p.handle, platform: "tiktok", name: p.name ?? p.handle, email: p.email, followers: 12_000 }).returning();
        const [ci] = await db.insert(schema.campaignInfluencers).values({ campaignId: id, influencerId: i.id, approvalStatus: "approved" }).returning();
        people[p.handle] = ci.id;
      }
      const form = await confirmCampaignBrief(brand.id, id, { objective: "videos", product: "Jelly mist", products: [], guidelines: "Show the texture in daylight.", budget: 2000, weeks: 4, offer, fee: v.fee ?? null });
      if ("error" in form) throw new Error(form.error);
      await saveCampaignAgreements(brand.id, id, null, [{ id: "usage", title: "Usage rights", body: "We may use the video in ads for 90 days." }]);
      const [brief] = await db.insert(schema.creatorBriefs).values({ brandId: brand.id, title: `${name} brief`, body: BODY, terms: { fee: v.fee ?? null, currency: "USD", due: null, usage: "ads", usageDays: 90, ships: offer === "gifted" }, createdBy: member.id }).returning();
      await kay.assignBrief(brand.id, id, brief.id);
      if (v.live !== false) {
        const { prepareFirstTouches } = await import("@/lib/creators/launch-mail");
        await prepareFirstTouches(id);
        const live = await kay.launchKayCampaign(brand.id, id, member.id);
        if ("error" in live) throw new Error(live.error);
        const { drainMailQueue } = await import("@/lib/mail/queue");
        for (let i = 0; i < 8; i += 1) {
          const report = await drainMailQueue(id);
          if (report.firstTouch.sent === 0) break;
        }
      }
      return { id, people, form: form.path, token: form.path.split("/").pop()!, briefId: brief.id };
    },

    push: async (notice: Notice | string, o: { auth?: string | null; token?: string } = {}) => {
      const body = typeof notice === "string" ? notice : JSON.stringify({ message: { data: Buffer.from(JSON.stringify(notice)).toString("base64"), messageId: "1", publishTime: new Date().toISOString() }, subscription: "projects/test/subscriptions/gmail" });
      const res = await push.POST(new NextRequest(`${APP}/api/mail/gmail-push${o.token ? `?token=${o.token}` : ""}`, { method: "POST", body, headers: o.auth === null ? {} : { authorization: o.auth ?? `Bearer ${PUSH}` } }));
      return { status: res.status, body: await res.json() as { queued: boolean; reason?: string } };
    },
    /** Every notice Pub/Sub is holding, delivered. */
    async deliverPushes() { const all = gmail.notices.splice(0); for (const x of all) await w.push(x); return all.length; },
    async cron(auth = `Bearer ${CRON}`) {
      const res = await mailCron.GET(new NextRequest(`${APP}/api/cron/mail`, { headers: { authorization: auth } }));
      // The mail cron no longer drafts. This test still checks the draft rules, so it runs that loop itself.
      const { runDraftAgent } = await import("@/lib/creators/agent");
      await runDraftAgent();
      return { status: res.status, body: res.status === 200 ? await res.json() as Report : null };
    },
    async daily() {
      // Drafts written in this pass, by the cron's own agent turn or the loop after it.
      const drafts = async () => (await db.select({ id: schema.outreachDrafts.id }).from(schema.outreachDrafts)).length;
      const start = await drafts();
      const report = await (await dayCron.GET(new NextRequest(`${APP}/api/cron/campaign-tick`, { headers: { authorization: `Bearer ${CRON}` } }))).json() as { scheduled: number; drafted: number; cancelled: number };
      const { runDraftAgent } = await import("@/lib/creators/agent");
      await runDraftAgent();
      return { ...report, drafted: (await drafts()) - start };
    },
    async watch() { return (await watchCron.GET(new NextRequest(`${APP}/api/cron/mail-watch`, { headers: { authorization: `Bearer ${CRON}` } }))).json(); },

    async waiting(campaignId: string) { return (await db.select().from(schema.outreachDrafts).where(eq(schema.outreachDrafts.campaignId, campaignId))).filter((d) => d.status === "pending_approval"); },
    /** A person reads every waiting email and says yes. */
    async approveAll(brandId: string, campaignId: string) {
      const all = await w.waiting(campaignId);
      for (const d of all) { const r = await workflow.approveDraft(brandId, member.id, d.id); if ("error" in r) throw new Error(r.error); }
      return all.length;
    },
    async column(brandId: string, campaignId: string, person: string) {
      const p = (await kay.getKayBoard(brandId, campaignId))?.people.find((x) => x.id === person);
      return p ?? null;
    },
    async messages(person: string) {
      const [t] = await db.select().from(schema.emailThreads).where(eq(schema.emailThreads.campaignInfluencerId, person));
      return t ? db.select().from(schema.emailMessages).where(eq(schema.emailMessages.threadId, t.id)).orderBy(schema.emailMessages.receivedAt) : [];
    },
    async events(person: string) { return (await db.select().from(schema.creatorEvents).where(eq(schema.creatorEvents.campaignInfluencerId, person))).map((e) => e.kind); },
    async stop() { vi.unstubAllGlobals(); const g = globalThis as unknown as { __kaviarPool?: { end(): Promise<void> } }; await g.__kaviarPool?.end(); g.__kaviarPool = undefined; },
  };
  return w;
}
export type World = Awaited<ReturnType<typeof startWorld>>;
type Sends = { sent: number; failed: number; skipped: number; cancelled: number; deferred: number };
export type Report = { ok: boolean; firstTouch: Sends; reply: Sends; inbound: { done: number; failed: number }; caughtUp: { read: number; failed: number }; portal: { sent: number; failed: number }; tick: { cancelled: number; scheduled: number; drafted: number } };
