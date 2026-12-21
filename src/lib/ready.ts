import "server-only";
import { desc, eq, sql } from "drizzle-orm";
import { db, schema } from "./db";
import { env } from "./env";
import { ingestAxiom } from "./axiom";
import { emailReady } from "./mail/resend";

export type ReadyCheck = { key: string; ok: boolean; detail: string };

export type ReadyReport = {
  ok: boolean;
  checks: ReadyCheck[];
  mailboxes_connected: number;
  mail_cron: string;
  watch_cron: string;
  mail_cron_age_min: number | null;
};

const ageMin = (at: Date | null) => (at ? Math.round((Date.now() - at.getTime()) / 60_000) : null);

async function lastRun(kind: "mail" | "mail_watch") {
  const [row] = await db.select().from(schema.mailRuns).where(eq(schema.mailRuns.kind, kind)).orderBy(desc(schema.mailRuns.startedAt)).limit(1);
  return row ?? null;
}

/** Config and live dependencies the rest of Kaviar needs before mail and cron can be trusted. */
export async function systemReady(): Promise<ReadyReport> {
  const checks: ReadyCheck[] = [];
  let mailboxes = 0;
  let mailCron = "unknown";
  let watchCron = "unknown";
  let mailAge: number | null = null;

  try {
    await db.execute(sql`select 1`);
    checks.push({ key: "database", ok: true, detail: "reachable" });
    const [boxes] = (await db.execute<{ n: number }>(sql`select count(*)::int as n from email_connections where status = 'connected'`)).rows;
    mailboxes = boxes?.n ?? 0;
    checks.push({ key: "mailboxes", ok: mailboxes > 0, detail: mailboxes > 0 ? `${mailboxes} connected` : "none connected" });
    const mail = await lastRun("mail");
    const watch = await lastRun("mail_watch");
    mailCron = mail?.status ?? "never";
    watchCron = watch?.status ?? "never";
    mailAge = ageMin(mail?.finishedAt ?? mail?.startedAt ?? null);
    const mailFresh = mail?.status === "success" && mailAge != null && mailAge <= 20;
    checks.push({ key: "mail_cron", ok: Boolean(mailFresh), detail: mail ? `${mail.status}, ${mailAge ?? "?"} min ago` : "never run" });
    checks.push({ key: "watch_cron", ok: !env.gmailPubSubTopic() || watch?.status === "success", detail: env.gmailPubSubTopic() ? (watch?.status ?? "never run") : "watch off" });
  } catch {
    checks.push({ key: "database", ok: false, detail: "unreachable" });
  }

  checks.push({ key: "cron_secret", ok: Boolean(env.cronSecret()), detail: env.cronSecret() ? "set" : "missing" });
  checks.push({ key: "google", ok: env.googleConfigured(), detail: env.googleConfigured() ? "set" : "missing" });
  checks.push({ key: "gmail_push", ok: Boolean(env.gmailPushSecret()), detail: env.gmailPushSecret() ? "set" : "missing" });
  checks.push({ key: "gmail_watch", ok: Boolean(env.gmailPubSubTopic()), detail: env.gmailPubSubTopic() ? "topic set" : "topic empty" });
  checks.push({ key: "resend", ok: emailReady(), detail: emailReady() ? "set" : "missing" });
  checks.push({ key: "axiom", ok: Boolean(process.env.AXIOM_TOKEN?.trim()), detail: process.env.AXIOM_TOKEN?.trim() ? "set" : "missing" });

  return {
    ok: checks.every((check) => check.ok),
    checks,
    mailboxes_connected: mailboxes,
    mail_cron: mailCron,
    watch_cron: watchCron,
    mail_cron_age_min: mailAge,
  };
}

export async function publishReady(): Promise<ReadyReport> {
  const report = await systemReady();
  const flags = Object.fromEntries(report.checks.map((check) => [`ready_${check.key}`, check.ok]));
  await ingestAxiom([
    {
      kind: "ready",
      ok: report.ok,
      mailboxes_connected: report.mailboxes_connected,
      mail_cron: report.mail_cron,
      watch_cron: report.watch_cron,
      mail_cron_age_min: report.mail_cron_age_min,
      missing: report.checks.filter((check) => !check.ok).map((check) => check.key).join(",") || null,
      ...flags,
    },
    ...report.checks.map((check) => ({ kind: "ready_check", key: check.key, ok: check.ok, detail: check.detail })),
  ]);
  return report;
}
