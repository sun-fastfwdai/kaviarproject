import { env } from "../env";

/**
 * What Kaviar's emails look like: the public site's paper, hairlines, pixel pictures and red button, built from tables because that is
 * what email apps draw. The pictures come from scripts/email-art.ts; their lettering is repeated in the alt text for readers who block
 * pictures. Never rename or remove a picture in public/mail: emails already sent keep loading it.
 */
export const ART = {
  brief: "New brief.", in: "You’re in.", got: "Got it.", way: "On its way.", yes: "It’s a yes.", take: "One more take.", due: "Due soon.", code: "Your code.", hello: "New sign-up.", mail: "New message.",
} as const;
export type Art = keyof typeof ART;

const INK = "#0C0C0C", MID = "#4E4E48", LINE = "#D9D7CF", PAPER = "#F7F6F2", RED = "#D63F20"; // the site's red for words: white on it is easy to read
const SANS = "'Instrument Sans',-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif", MONO = "'Chivo Mono',ui-monospace,SFMono-Regular,Menlo,Consolas,monospace";
const TABLE = `role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"`;
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const words = (s: string) => esc(s).replace(/\n/g, "<br>");

const paragraph = (l: string) => `<p style="margin:0 0 14px;font-family:${SANS};font-size:16px;line-height:24px;color:${INK}">${words(l)}</p>`;
const ruled = (rows: string[]) => `<table ${TABLE} style="margin:4px 0 18px;border-top:1px solid ${LINE}">${rows.join("")}</table>`;
const cell = (style: string, inner: string, more = "") => `<td valign="top"${more} style="padding:11px 0;border-bottom:1px solid ${LINE};${style}">${inner}</td>`;
const mono = (color: string) => `font-family:${MONO};font-size:13px;line-height:22px;color:${color}`, sans = `font-family:${SANS};font-size:15px;line-height:22px;color:${INK}`;

const STEP = /^(\d)\. (.+)$/, NOTE = /^• (?:(\d+:\d\d) )?([\s\S]+)$/, FACT = /^([^:“”.\n]{2,32}): (\S[\s\S]*)$/;
const value = (v: string) => (/^https:\/\/\S+$/.test(v) && URL.canParse(v) ? `<a href="${esc(v)}" style="color:${RED}">${esc(new URL(v).hostname.replace(/^www\./, ""))}</a>` : words(v));
/** Steps ("1. …"), notes ("• 0:12 …") and facts ("Due: …") become ruled rows; everything else is a paragraph. */
function body(lines: string[]): string {
  const out: string[] = []; let rows: string[] = [], was = "";
  const close = () => { if (rows.length) out.push(ruled(rows)); rows = []; };
  for (const l of lines) {
    if (!l) continue;
    const step = l.match(STEP), note = l.match(NOTE), fact = l.match(FACT), kind = step ? "step" : note ? "note" : fact ? "fact" : "";
    if (kind !== was) close();
    was = kind;
    if (step) rows.push(`<tr>${cell(mono(RED), step[1], ` width="26"`)}${cell(sans, words(step[2]))}</tr>`);
    else if (note) rows.push(`<tr>${cell(mono(RED), note[1] ?? "&#9632;", ` width="${note[1] ? 48 : 26}"`)}${cell(sans, words(note[2]))}</tr>`);
    else if (fact) rows.push(`<tr>${cell(`padding-right:14px;${mono(MID)}`, esc(fact[1]), ` width="38%"`)}${cell(`${sans};overflow-wrap:anywhere`, value(fact[2]))}</tr>`);
    else out.push(paragraph(l));
  }
  close();
  return out.join("");
}

/**
 * One layout for every email: a picture, the words, one button at most, a large code at most. `from` is for mail a brand sends its own
 * shoppers: their name on top, no Kaviar picture or mark, and their words left as written.
 */
export function layout(v: { lines: string[]; art?: Art; button?: { label: string; href: string }; code?: string; foot?: string; from?: string }): { text: string; html: string } {
  const text = [...v.lines, ...(v.code ? ["", v.code] : []), ...(v.button ? ["", `${v.button.label}: ${v.button.href}`] : []), "", v.foot ?? "Kaviar"].join("\n");
  const at = `${env.appUrl()}/mail`, peek = v.lines.find((l) => l && !/^Hi [^.!?]*,$/.test(l)) ?? "";
  const head = v.from
    ? `<tr><td style="padding:18px 28px;border-bottom:1px solid ${LINE};font-family:${SANS};font-size:16px;line-height:22px;font-weight:700;color:${INK}">${esc(v.from)}</td></tr>`
    : `<tr><td bgcolor="${PAPER}" style="padding:0;border-bottom:1px solid ${LINE};background:${PAPER}"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td style="padding:9px 22px 9px 19px;border-right:1px solid ${LINE};font-family:${SANS};font-size:15px;font-weight:700;color:${INK}"><img src="${at}/mark.png" width="50" height="38" alt="Kaviar" style="display:block;border:0"></td></tr></table></td></tr>`;
  const art = v.art && !v.from ? `<tr><td style="padding:0;border-bottom:1px solid ${LINE};line-height:0"><img src="${at}/${v.art}.gif" width="558" alt="${esc(ART[v.art])}" style="display:block;width:100%;height:auto;border:0;font-family:${SANS};font-size:28px;line-height:44px;font-weight:700;color:${INK}"></td></tr>` : "";
  const code = v.code ? `<table ${TABLE} style="margin:6px 0 14px"><tr><td align="center" bgcolor="${PAPER}" style="padding:18px 0 18px 10px;border:1px solid ${LINE};background:${PAPER};font-family:${MONO};font-size:34px;line-height:40px;font-weight:600;letter-spacing:10px;color:${INK}">${esc(v.code)}</td></tr></table>` : "";
  const button = v.button ? `<table ${TABLE} style="margin:10px 0 0"><tr><td align="center" bgcolor="${RED}" style="background:${RED}"><a href="${esc(v.button.href)}" style="display:block;padding:14px 18px;font-family:${MONO};font-size:14px;line-height:20px;font-weight:600;color:#FFFFFF;text-decoration:none">${esc(v.button.label)}</a></td></tr></table>` : "";
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light only"><meta name="supported-color-schemes" content="light only"></head><body style="margin:0;padding:0;background:${PAPER}"><div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(peek.slice(0, 140))}</div><table ${TABLE} bgcolor="${PAPER}" style="background:${PAPER}"><tr><td align="center" style="padding:24px 12px 32px"><table ${TABLE} style="max-width:560px"><tr><td style="padding:0"><table ${TABLE} bgcolor="#FFFFFF" style="background:#FFFFFF;border:1px solid ${LINE}">${head}${art}<tr><td align="left" style="padding:28px 28px 30px">${v.from ? v.lines.map(paragraph).join("") : body(v.lines)}${code}${button}</td></tr></table></td></tr><tr><td align="left" style="padding:14px 2px 0;font-family:${SANS};font-size:13px;line-height:19px;color:${MID}">${esc(v.foot ?? "Kaviar")}</td></tr></table></td></tr></table></body></html>`;
  return { text, html };
}

/**
 * Outreach from a brand's own Gmail. It reads like a person's email: no frame and no picture, which is what keeps a first email in the inbox.
 * Our type and hairline, links in our red, and the signup link as one square red button.
 */
export function letter(v: { body: string; button?: { label: string; href: string }; stop?: { href: string; postal: string | null } }): string {
  const linked = (p: string) => words(p).replace(/https?:\/\/[^\s<]+/g, (url) => `<a href="${url}" style="color:${RED}">${url}</a>`);
  const paras = v.body.trim().split(/\n{2,}/).map((p) => `<p style="margin:0 0 14px;font-family:${SANS};font-size:15px;line-height:23px;color:${INK}">${linked(p)}</p>`).join("");
  const button = v.button ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:4px 0 18px"><tr><td bgcolor="${RED}" style="background:${RED}"><a href="${esc(v.button.href)}" style="display:inline-block;padding:12px 20px;font-family:${MONO};font-size:14px;line-height:20px;font-weight:600;color:#FFFFFF;text-decoration:none">${esc(v.button.label)}</a></td></tr></table>` : "";
  const stop = v.stop ? `<p style="margin:20px 0 0;padding-top:12px;border-top:1px solid ${LINE};font-family:${SANS};font-size:12px;line-height:18px;color:${MID}"><a href="${esc(v.stop.href)}" style="color:${MID}">Stop hearing from us</a>${v.stop.postal ? ` · ${esc(v.stop.postal)}` : ""}</p>` : "";
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;padding:0"><div style="max-width:560px">${paras}${button}${stop}</div></body></html>`;
}
