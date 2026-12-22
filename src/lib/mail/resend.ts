import "server-only";
import { ingestAxiom } from "../axiom";
import { localInfraEnabled } from "../localInfra";
import { captureLocalMail } from "./localGmail";

/**
 * Email that goes to people outside the team (creators), sent through Resend. With no key set nothing is sent and callers keep the
 * email as "held", so every screen works before the key exists and starts sending the moment it does.
 */
const key = () => (process.env.RESEND_API_KEY ?? "").trim();
// Resend only delivers from a verified domain. The name is Kaviar even when RESEND_FROM still says Seedling.
const from = () => "Kaviar <no-reply@fastfwdai.com>";
// With local infra on, nothing leaves this machine: every email is kept in the local outbox instead (never on Vercel).
// Off Vercel with no key (a laptop demo), app emails are kept in the same outbox instead of being dropped.
const keepHere = () => localInfraEnabled() || (!key() && !process.env.VERCEL);
export const emailReady = () => Boolean(key()) || keepHere();

/** `key`: the same key twice within a day is one email, so trying again after a timeout can't send it twice. */
export type Mail = { to: string | string[]; subject: string; text: string; html: string; key?: string };
/** Null when email isn't connected. Otherwise the provider's id for the message, or why it didn't go. */
export async function sendMail(m: Mail): Promise<{ id: string } | { error: string } | null> {
  if (keepHere()) return captureLocalMail({ ...m, from: from() });
  if (!emailReady()) return null;
  // A laptop demo's made-up logins (name@….localhost) are never mailed.
  const to = (Array.isArray(m.to) ? m.to : [m.to]).filter((a) => !/\.localhost$/i.test(a.trim()));
  if (!to.length) return { error: "Not a real address" };
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: `Bearer ${key()}`, "content-type": "application/json", ...(m.key ? { "idempotency-key": m.key } : {}) },
      body: JSON.stringify({ from: from(), to, subject: m.subject, text: m.text, html: m.html }),
      signal: AbortSignal.timeout(15_000),
    });
    const j = (await res.json().catch(() => ({}))) as { id?: string; message?: string };
    if (!res.ok || !j.id) {
      const detail = String(j.message ?? `Email service answered ${res.status}`).slice(0, 200);
      console.error(`[mail] ${res.status} ${detail}`);
      await ingestAxiom([{ kind: "resend", ok: false, httpStatus: res.status, detail }]);
      return { error: detail };
    }
    await ingestAxiom([{ kind: "resend", ok: true, httpStatus: res.status }]);
    return { id: j.id };
  } catch (e) {
    const detail = (e instanceof Error ? e.message : String(e)).slice(0, 200);
    console.error("[mail]", detail);
    await ingestAxiom([{ kind: "resend", ok: false, detail: "The email service didn’t answer." }]);
    return { error: "The email service didn’t answer." };
  }
}
