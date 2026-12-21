import { NextResponse, type NextRequest } from "next/server";
import { approveAccess, askedAccess } from "@/lib/access/request";

const safe = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`); // names and emails here were typed by strangers
/** The same paper, hairlines and red button as the email it opens from. */
const page = (title: string, text: string, k?: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${safe(title)}</title></head><body style="margin:0;padding:48px 16px;background:#F7F6F2;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;color:#0C0C0C"><main style="max-width:560px;margin:0 auto;background:#fff;border:1px solid #D9D7CF"><div style="background:#F7F6F2;border-bottom:1px solid #D9D7CF"><img src="/mail/mark.png" width="50" height="38" alt="Kaviar" style="display:block;padding:9px 22px 9px 19px"></div><img src="/mail/hello.gif" alt="" style="display:block;width:100%;height:auto;border-bottom:1px solid #D9D7CF"><div style="padding:28px"><h1 style="font-size:22px;line-height:28px;margin:0 0 8px;overflow-wrap:anywhere">${safe(title)}</h1><p style="margin:0;font-size:16px;line-height:24px;color:#4E4E48;overflow-wrap:anywhere">${safe(text)}</p>${k ? `<form method="post" style="margin:22px 0 0"><input type="hidden" name="k" value="${safe(k)}"><button style="display:block;width:100%;font:600 14px/20px ui-monospace,Menlo,Consolas,monospace;color:#fff;background:#D63F20;border:0;border-radius:0;padding:14px 18px;cursor:pointer">Approve</button></form>` : ""}</div></main></body></html>`;
const show = (html: string, status = 200) => new NextResponse(html, { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer" } });

/** The link in the team's approval email. It shows who asked; only the button lets them in, because mail scanners open links too. */
export async function GET(req: NextRequest) {
  const k = req.nextUrl.searchParams.get("k") ?? undefined, who = await askedAccess(k);
  if (!who) return show(page("Couldn’t approve", "This approval link has expired."), 410);
  return who.approved ? show(page("Already approved", `${who.name} can sign in.`)) : show(page(`Approve ${who.name}?`, `${who.as} · ${who.email}`, k));
}

export async function POST(req: NextRequest) {
  const k = (await req.formData().catch(() => null))?.get("k"), r = await approveAccess(typeof k === "string" ? k : undefined);
  return show(page(r.ok ? "Approved" : "Couldn’t approve", r.detail), r.ok ? 200 : 410);
}
