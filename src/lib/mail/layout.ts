import { env } from "../env";

/**
 * What Kaviar's emails look like: the public site's paper, hairlines, pixel pictures and red button, built from tables because that is
 * what email apps draw. The pictures come from scripts/email-art.ts; their lettering is repeated in the alt text for readers who block
 * pictures. Never rename or remove a picture in public/mail: emails already sent keep loading it.
 */
export const ART = {
  brief: "New brief.", in: "You’re in.", got: "Got it.", way: "On its way.", yes: "It’s a yes.", take: "One more take.", due: "Due soon.", code: "Your code.", hello: "New sign-up.", mail: "New message.", hi: "Hi there.",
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

const brandHead = (name: string) => `<tr><td style="padding:18px 28px;border-bottom:1px solid ${LINE};font-family:${SANS};font-size:16px;line-height:22px;font-weight:700;color:${INK}">${esc(name)}</td></tr>`;
const markHead = (at: string) => `<tr><td bgcolor="${PAPER}" style="padding:0;border-bottom:1px solid ${LINE};background:${PAPER}"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td style="padding:9px 22px 9px 19px;border-right:1px solid ${LINE};font-family:${SANS};font-size:15px;font-weight:700;color:${INK}"><img src="${at}/mark.png" width="50" height="38" alt="Kaviar" style="display:block;border:0"></td></tr></table></td></tr>`;
const picture = (at: string, art: Art) => `<tr><td style="padding:0;border-bottom:1px solid ${LINE};line-height:0"><img src="${at}/${art}.gif" width="558" alt="${esc(ART[art])}" style="display:block;width:100%;height:auto;border:0;font-family:${SANS};font-size:28px;line-height:44px;font-weight:700;color:${INK}"></td></tr>`;
const wideButton = (b: { label: string; href: string }) => `<table ${TABLE} style="margin:10px 0 0"><tr><td align="center" bgcolor="${RED}" style="background:${RED}"><a href="${esc(b.href)}" style="display:block;padding:14px 18px;font-family:${MONO};font-size:14px;line-height:20px;font-weight:600;color:#FFFFFF;text-decoration:none">${esc(b.label)}</a></td></tr></table>`;
/** The page every email sits on: paper, one white card with hairlines, and a line under it. `top` and `inside` and `foot` are already HTML. */
const page = (peek: string, top: string, inside: string, foot: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light only"><meta name="supported-color-schemes" content="light only"></head><body style="margin:0;padding:0;background:${PAPER}"><div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(peek.slice(0, 140))}</div><table ${TABLE} bgcolor="${PAPER}" style="background:${PAPER}"><tr><td align="center" style="padding:24px 12px 32px"><table ${TABLE} style="max-width:560px"><tr><td style="padding:0"><table ${TABLE} bgcolor="#FFFFFF" style="background:#FFFFFF;border:1px solid ${LINE}">${top}<tr><td align="left" style="padding:28px 28px 30px">${inside}</td></tr></table></td></tr><tr><td align="left" style="padding:14px 2px 0;font-family:${SANS};font-size:13px;line-height:19px;color:${MID}">${foot}</td></tr></table></td></tr></table></body></html>`;
const GREETING = /^Hi [^.!?]*,$/;

/**
 * One layout for every email: a picture, the words, one button at most, a large code at most. `from` is for mail a brand sends its own
 * shoppers: their name on top, no Kaviar picture or mark, and their words left as written.
 */
export function layout(v: { lines: string[]; art?: Art; button?: { label: string; href: string }; code?: string; foot?: string; from?: string }): { text: string; html: string } {
  const text = [...v.lines, ...(v.code ? ["", v.code] : []), ...(v.button ? ["", `${v.button.label}: ${v.button.href}`] : []), "", v.foot ?? "Kaviar"].join("\n");
  const at = `${env.appUrl()}/mail`, peek = v.lines.find((l) => l && !GREETING.test(l)) ?? "";
  const top = `${v.from ? brandHead(v.from) : markHead(at)}${v.art && !v.from ? picture(at, v.art) : ""}`;
  const code = v.code ? `<table ${TABLE} style="margin:6px 0 14px"><tr><td align="center" bgcolor="${PAPER}" style="padding:18px 0 18px 10px;border:1px solid ${LINE};background:${PAPER};font-family:${MONO};font-size:34px;line-height:40px;font-weight:600;letter-spacing:10px;color:${INK}">${esc(v.code)}</td></tr></table>` : "";
  const html = page(peek, top, `${v.from ? v.lines.map(paragraph).join("") : body(v.lines)}${code}${v.button ? wideButton(v.button) : ""}`, esc(v.foot ?? "Kaviar"));
  return { text, html };
}

const BULLET = /^[-–•] +(\S.*)$/;
const linked = (p: string) => words(p).replace(/https?:\/\/[^\s<]+/g, (url) => `<a href="${url}" style="color:${RED}">${url}</a>`);
/**
 * What a person or the agent wrote, kept as written: each paragraph stays a paragraph, and a list of "- " lines becomes ruled rows.
 * A sentence with a colon in it stays a sentence. Only a list is turned into rows, because only a list was written as one.
 */
function prose(text: string): string {
  const out: string[] = [];
  for (const block of text.trim().split(/\n{2,}/)) {
    let said: string[] = [], rows: string[] = [];
    const flush = () => {
      if (said.length) out.push(`<p style="margin:0 0 14px;font-family:${SANS};font-size:16px;line-height:24px;color:${INK}">${linked(said.join("\n"))}</p>`);
      if (rows.length) out.push(ruled(rows));
      said = []; rows = [];
    };
    for (const line of block.split("\n")) {
      const item = line.trim().match(BULLET);
      if (item) { if (said.length) flush(); rows.push(`<tr>${cell(mono(RED), "&#9632;", ` width="26"`)}${cell(sans, linked(item[1]))}</tr>`); }
      else if (line.trim()) { if (rows.length) flush(); said.push(line.trim()); }
    }
    flush();
  }
  return out.join("");
}

/**
 * Outreach and replies from a brand's own Gmail, in the same layout as every other email: the brand's name on top, a picture, the
 * words as they were written, the signup link as the one red button, and the way to stop hearing from us under the card.
 * With no brand it carries Kaviar's mark; with no picture it is the card and the words alone.
 */
export function letter(v: { body: string; brand?: string; art?: Art; button?: { label: string; href: string }; stop?: { href: string; postal: string | null } }): string {
  const at = `${env.appUrl()}/mail`, peek = v.body.split("\n").map((l) => l.trim()).find((l) => l && !GREETING.test(l)) ?? "";
  const top = `${v.brand ? brandHead(v.brand) : markHead(at)}${v.art ? picture(at, v.art) : ""}`;
  const stop = v.stop ? `<a href="${esc(v.stop.href)}" style="color:${MID}">Stop hearing from us</a>${v.stop.postal ? ` · ${esc(v.stop.postal)}` : ""}` : "";
  const foot = [v.brand ? esc(v.brand) : "", stop].filter(Boolean).join(" · ") || "Kaviar";
  return page(peek, top, `${prose(v.body)}${v.button ? wideButton(v.button) : ""}`, foot);
}
