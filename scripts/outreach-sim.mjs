#!/usr/bin/env node
/**
 * Real-Gmail outreach scenarios against a Kaviar campaign.
 * Sends only with --confirm-send, and only to owned plus-aliases.
 */
import { mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
loadEnv(resolve(root, ".env.local"));

const SCENARIOS = [
  { id: "accept", reply: "Thanks for reaching out. I am interested and accept the collaboration and the proposed compensation. Please send the next steps." },
  { id: "haggle", reply: "I am interested, but I would need $750 USD for this collaboration. Is that budget possible?" },
  { id: "decline", reply: "Thank you for thinking of me, but I am not interested in this collaboration. Please close this opportunity." },
  { id: "ghost", reply: null },
];
const ALLOWED = /^(si\.choi85|sungiledev)(\+[a-z0-9._-]+)?@gmail\.com$/i;

const args = process.argv.slice(2);
const valueAfter = (flag) => {
  const index = args.indexOf(flag);
  return index >= 0 ? args[index + 1] : undefined;
};
const campaignId = valueAfter("--campaign");
const selected = valueAfter("--scenario") ?? "all";
const timeoutSeconds = Number(valueAfter("--timeout") ?? 90);
const runId = valueAfter("--run-id") ?? new Date().toISOString().replace(/\D/g, "").slice(0, 14);
const base = (process.env.APP_URL ?? "http://127.0.0.1:3000").replace(/\/$/, "");
const creatorEmail = (process.env.SIM_CREATOR_EMAIL ?? "").trim().toLowerCase();
const creatorRefresh = (process.env.SIM_CREATOR_REFRESH_TOKEN ?? "").trim();
const scenarios = selected === "all" ? SCENARIOS : SCENARIOS.filter((item) => item.id === selected);

if (!campaignId || !args.includes("--confirm-send")) {
  console.error("Usage: node scripts/outreach-sim.mjs --campaign <campaign-id> [--all|--scenario accept] --confirm-send");
  process.exit(1);
}
if (!scenarios.length) {
  console.error(`Unknown scenario: ${selected}`);
  process.exit(1);
}
if ((process.env.OUTREACH_TEST_RECIPIENTS_ONLY ?? "").trim() !== "1") {
  console.error("Set OUTREACH_TEST_RECIPIENTS_ONLY=1 before a real-mail simulation");
  process.exit(1);
}
if ((process.env.LOCAL_INFRA ?? "").trim() === "1") {
  console.error("Turn LOCAL_INFRA off before a real-mail simulation");
  process.exit(1);
}
if (!ALLOWED.test(creatorEmail) || !creatorRefresh) {
  console.error("Set SIM_CREATOR_EMAIL to si.choi85 or sungiledev, and SIM_CREATOR_REFRESH_TOKEN");
  process.exit(1);
}
if (!process.env.DATABASE_URL || !process.env.CRON_SECRET || !process.env.GOOGLE_CLIENT_ID || !process.env.GOOGLE_CLIENT_SECRET) {
  console.error("DATABASE_URL, CRON_SECRET, GOOGLE_CLIENT_ID, and GOOGLE_CLIENT_SECRET are required");
  process.exit(1);
}

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const startedAt = new Date();
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

try {
  const campaign = await one(`select c.id, c.brand_id, c.name, b.name as brand_name from campaigns c join brands b on b.id = c.brand_id where c.id = $1`, [campaignId]);
  if (!campaign) throw new Error(`Campaign not found: ${campaignId}`);
  const boxes = await many(
    `select e.id, e.email from brand_outreach_mailboxes a join email_connections e on e.id = a.email_connection_id where a.brand_id = $1 and e.status = 'connected'`,
    [campaign.brand_id],
  );
  if (!boxes.length) throw new Error("Assign a connected Gmail address to this brand first");

  const recipients = [];
  for (const scenario of scenarios) {
    const email = alias(creatorEmail, scenario.id, runId);
    if (!ALLOWED.test(email)) throw new Error(`Refusing ${email}`);
    const handle = `sim-${runId}-${scenario.id}`.slice(0, 40);
    const person = await one(
      `insert into influencers (handle, platform, name, email) values ($1, 'tiktok', $2, $3)
       on conflict (platform, handle) do update set email = excluded.email
       returning id`,
      [handle, `Simulation ${scenario.id}`, email],
    );
    const ci = await one(
      `insert into campaign_influencers (campaign_id, influencer_id, approval_status) values ($1, $2, 'approved')
       on conflict (campaign_id, influencer_id) do update set approval_status = 'approved'
       returning id`,
      [campaignId, person.id],
    );
    recipients.push({ scenarioId: scenario.id, email, campaignInfluencerId: ci.id, reply: scenario.reply });
  }

  for (const recipient of recipients) {
    const draft = await one(
      `insert into outreach_drafts (campaign_id, campaign_influencer_id, intent, thread_mode, subject, body, status, approved_at)
       values ($1, $2, 'first_touch', 'new', $3, $4, 'queued', now()) returning id`,
      [campaignId, recipient.campaignInfluencerId, `${campaign.brand_name} collaboration`, `Hi, ${campaign.brand_name} would like to work with you on ${campaign.name}.`],
    );
    await pool.query(
      `insert into outreach_send_jobs (draft_id, campaign_id, brand_id, kind, available_at) values ($1, $2, $3, 'first_touch', now())`,
      [draft.id, campaignId, campaign.brand_id],
    );
  }

  await cron();
  const token = await refresh(creatorRefresh);
  const found = await pollCreator(token, recipients);
  for (const recipient of recipients) {
    const thread = found.get(recipient.scenarioId);
    recipient.delivered = Boolean(thread);
    if (!thread || !recipient.reply) continue;
    const last = thread.messages.at(-1);
    await sendCreatorReply({
      accessToken: token,
      from: recipient.email,
      to: thread.brandEmail,
      subject: /^re:/i.test(last?.subject ?? "") ? last.subject : `Re: ${last?.subject ?? "Collaboration"}`,
      text: recipient.reply,
      threadId: thread.threadId,
      inReplyTo: last?.rfcMessageId ?? null,
    });
    recipient.replied = true;
  }

  await sleep(3000);
  await cron();

  const report = {
    runId,
    campaignId,
    startedAt: startedAt.toISOString(),
    finishedAt: new Date().toISOString(),
    scenarios: recipients.map((recipient) => ({
      id: recipient.scenarioId,
      email: recipient.email,
      delivered: Boolean(recipient.delivered),
      replied: Boolean(recipient.replied),
      ghost: recipient.reply == null,
    })),
  };
  const dir = resolve(root, "tmp/outreach-sim", runId);
  mkdirSync(dir, { recursive: true });
  writeFileSync(resolve(dir, "report.json"), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
} finally {
  await pool.end();
}

function loadEnv(path) {
  if (!existsSync(path)) return;
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    const match = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!match || line.trim().startsWith("#")) continue;
    if (process.env[match[1]] !== undefined) continue;
    process.env[match[1]] = match[2].replace(/^["']|["']$/g, "");
  }
}

function alias(email, scenarioId, id) {
  const match = email.match(/^([^+@]+)(?:\+[^@]+)?@(gmail\.com)$/);
  if (!match) throw new Error("SIM_CREATOR_EMAIL must be a gmail.com address");
  return `${match[1]}+sim-${id}-${scenarioId}@${match[2]}`;
}

async function one(sql, params) {
  const { rows } = await pool.query(sql, params);
  return rows[0] ?? null;
}
async function many(sql, params) {
  const { rows } = await pool.query(sql, params);
  return rows;
}

async function cron() {
  const res = await fetch(`${base}/api/cron/mail`, { headers: { authorization: `Bearer ${process.env.CRON_SECRET}` } });
  if (!res.ok) throw new Error(`cron ${res.status}: ${await res.text()}`);
  return res.json();
}

async function refresh(refreshToken) {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: process.env.GOOGLE_CLIENT_ID,
      client_secret: process.env.GOOGLE_CLIENT_SECRET,
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    }),
  });
  const body = await res.json();
  if (!res.ok || !body.access_token) throw new Error(body.error_description || body.error || "Could not refresh the creator token");
  return body.access_token;
}

async function pollCreator(accessToken, recipients) {
  const deadline = Date.now() + timeoutSeconds * 1000;
  const found = new Map();
  while (Date.now() < deadline && found.size < recipients.length) {
    const list = await gmail(accessToken, `https://gmail.googleapis.com/gmail/v1/users/me/threads?q=${encodeURIComponent(`after:${Math.floor(startedAt.getTime() / 1000) - 60}`)}`);
    for (const item of list.threads ?? []) {
      if ([...found.values()].some((entry) => entry.threadId === item.id)) continue;
      const thread = await gmail(accessToken, `https://gmail.googleapis.com/gmail/v1/users/me/threads/${item.id}?format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Subject&metadataHeaders=Message-ID`);
      const messages = (thread.messages ?? []).map(readMeta);
      for (const recipient of recipients) {
        if (found.has(recipient.scenarioId)) continue;
        const hit = messages.find((message) => message.to?.toLowerCase() === recipient.email);
        if (hit) found.set(recipient.scenarioId, { threadId: item.id, brandEmail: hit.from, messages });
      }
    }
    if (found.size < recipients.length) await sleep(3000);
  }
  return found;
}

function readMeta(message) {
  const headers = Object.fromEntries((message.payload?.headers ?? []).map((h) => [h.name.toLowerCase(), h.value]));
  return {
    from: address(headers.from),
    to: address(headers.to),
    subject: headers.subject ?? "",
    rfcMessageId: headers["message-id"] ?? null,
  };
}

function address(value) {
  if (!value) return "";
  const angle = value.match(/<([^>]+)>/);
  return (angle ? angle[1] : value).trim().toLowerCase();
}

async function sendCreatorReply(v) {
  const raw = [
    `From: ${v.from}`,
    `To: ${v.to}`,
    `Subject: ${v.subject}`,
    v.inReplyTo ? `In-Reply-To: ${v.inReplyTo}` : null,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "",
    v.text,
  ].filter((line) => line != null).join("\r\n");
  await gmail(v.accessToken, "https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ raw: Buffer.from(raw).toString("base64url"), threadId: v.threadId }),
  });
}

async function gmail(accessToken, url, init = {}) {
  const res = await fetch(url, { ...init, headers: { authorization: `Bearer ${accessToken}`, ...(init.headers ?? {}) } });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error?.message || `Gmail ${res.status}`);
  return body;
}
