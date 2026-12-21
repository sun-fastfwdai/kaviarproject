import "server-only";
import { ingestAxiom } from "../axiom";

/**
 * Email that goes to people outside the team (creators), sent through Resend. With no key set nothing is sent and callers keep the
 * email as "held", so every screen works before the key exists and starts sending the moment it does.
 */
const key = () => (process.env.RESEND_API_KEY ?? "").trim();
// Resend only delivers from a verified domain. The name is Kaviar even when RESEND_FROM still says Seedling.
const from = () => "Kaviar <no-reply@fastfwdai.com>";
export const emailReady = () => Boolean(key());

/** `key`: the same key twice within a day is one email, so trying again after a timeout can't send it twice. */
export type Mail = { to: string | string[]; subject: string; text: string; html: string; key?: string };
/** Null when email isn't connected. Otherwise the provider's id for the message, or why it didn't go. */
export async function sendMail(m: Mail): Promise<{ id: string } | { error: string } | null> {
  if (!emailReady()) return null;
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: `Bearer ${key()}`, "content-type": "application/json", ...(m.key ? { "idempotency-key": m.key } : {}) },
      body: JSON.stringify({ from: from(), to: Array.isArray(m.to) ? m.to : [m.to], subject: m.subject, text: m.text, html: m.html }),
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
