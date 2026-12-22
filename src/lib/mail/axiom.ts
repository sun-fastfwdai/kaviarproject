import "server-only";
import { ingestAxiom, type AxiomEvent } from "../axiom";
import type { MailStatus } from "./status";

export type MailAxiomEvent = AxiomEvent;

/** Send mail telemetry. A failed ingest must not fail the send or the receive. */
export async function ingestMailAxiom(events: MailAxiomEvent[]): Promise<void> {
  await ingestAxiom(events);
}

export async function publishMailStatus(status: MailStatus): Promise<void> {
  const card = (key: string) => status.system.find((item) => item.key === key);
  const pipeline = Object.fromEntries(status.pipeline.map((item) => [item.key, item.value]));
  const stuck = Object.fromEntries(status.stuck.map((item) => [item.key, item.count]));
  await ingestMailAxiom([{
    kind: "status",
    cron: card("cron")?.value ?? "unknown",
    cron_tone: card("cron")?.tone ?? "off",
    watch_cron: card("watch-cron")?.value ?? "unknown",
    watch_cron_tone: card("watch-cron")?.tone ?? "off",
    push: card("push")?.value ?? "unknown",
    push_tone: card("push")?.tone ?? "off",
    token: card("token")?.value ?? "unknown",
    token_tone: card("token")?.tone ?? "off",
    watch: card("watch")?.value ?? "unknown",
    watch_tone: card("watch")?.tone ?? "off",
    drafts: pipeline.drafts ?? 0,
    send_queued: pipeline.send_queued ?? 0,
    first_queued: pipeline.first_queued ?? 0,
    reply_queued: pipeline.reply_queued ?? 0,
    send_failed: pipeline.send_failed ?? 0,
    inbound_queued: pipeline.inbound_queued ?? 0,
    inbound_failed: pipeline.inbound_failed ?? 0,
    replies_waiting: pipeline.replies ?? 0,
    reply_drafts: pipeline.reply_drafts ?? 0,
    orphan_drafts: stuck.orphan ?? 0,
    pin_mismatch: stuck.pin ?? 0,
    send_only: stuck.send_only ?? 0,
    watch_expired: stuck.watch ?? 0,
    mailboxes: status.mailboxes.length,
    mailboxes_connected: status.mailboxes.filter((box) => box.status === "connected").length,
    mailboxes_stale_push: status.mailboxes.filter((box) => box.stalePush).length,
    failures: status.failures.length,
  }]);
}
