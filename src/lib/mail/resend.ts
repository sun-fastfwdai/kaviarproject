import "server-only";

/**
 * Email that goes to people outside the team (creators), sent through Resend. With no key set nothing is sent and callers keep the
 * email as "held", so every screen works before the key exists and starts sending the moment it does.
 */
const key = () => (process.env.RESEND_API_KEY ?? "").trim();
// Resend only delivers from a verified domain. fastfwdai.com is verified; seedling.app and onboarding@resend.dev are refused.
const VERIFIED_FROM = "Kaviar <no-reply@fastfwdai.com>";
const from = () => {
  const raw = (process.env.RESEND_FROM ?? "").trim().replace(/@seedling\.app\b/gi, "@fastfwdai.com");
  const domain = raw.match(/@([^>\s]+)/)?.[1]?.toLowerCase();
  return domain === "fastfwdai.com" ? raw : VERIFIED_FROM;
};
export const emailReady = () => Boolean(key());

export type Mail = { to: string | string[]; subject: string; text: string; html: string };
/** Null when email isn't connected. Otherwise the provider's id for the message, or why it didn't go. */
export async function sendMail(m: Mail): Promise<{ id: string } | { error: string } | null> {
  if (!emailReady()) return null;
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: `Bearer ${key()}`, "content-type": "application/json" },
      body: JSON.stringify({ from: from(), to: Array.isArray(m.to) ? m.to : [m.to], subject: m.subject, text: m.text, html: m.html }),
      signal: AbortSignal.timeout(15_000),
    });
    const j = (await res.json().catch(() => ({}))) as { id?: string; message?: string };
    if (!res.ok || !j.id) { console.error(`[mail] ${res.status} ${String(j.message ?? "").slice(0, 200)}`); return { error: String(j.message ?? `Email service answered ${res.status}`).slice(0, 200) }; }
    return { id: j.id };
  } catch (e) {
    console.error("[mail]", (e as Error).message.slice(0, 200));
    return { error: "The email service didn’t answer." };
  }
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
/** One plain layout for every email: the words, one button at most, a large code at most. */
export function layout(v: { lines: string[]; button?: { label: string; href: string }; code?: string; foot?: string }): { text: string; html: string } {
  const text = [...v.lines, ...(v.code ? ["", v.code] : []), ...(v.button ? ["", `${v.button.label}: ${v.button.href}`] : []), "", v.foot ?? "Kaviar"].join("\n");
  const p = v.lines.map((l) => (l ? `<p style="margin:0 0 12px;font-size:15px;line-height:22px;color:#1c1b19">${esc(l)}</p>` : "")).join("");
  const code = v.code ? `<p style="margin:16px 0;font-size:30px;line-height:36px;font-weight:600;letter-spacing:6px;color:#1c1b19;font-family:ui-monospace,Menlo,monospace">${esc(v.code)}</p>` : "";
  const btn = v.button ? `<p style="margin:20px 0 4px"><a href="${esc(v.button.href)}" style="display:inline-block;padding:11px 18px;border-radius:9px;background:#1c1b19;color:#ffffff;font-size:14px;font-weight:600;text-decoration:none">${esc(v.button.label)}</a></p>` : "";
  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;padding:24px 12px;background:#f5f4f1;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border:1px solid #e7e5e0;border-radius:14px"><tr><td style="padding:26px 28px 22px"><p style="margin:0 0 18px;font-size:16px;font-weight:700;color:#1c1b19">Kaviar</p>${p}${code}${btn}</td></tr></table><p style="margin:14px 0 0;font-size:12px;color:#8b8883">${esc(v.foot ?? "Kaviar")}</p></td></tr></table></body></html>`;
  return { text, html };
}
