import "server-only";
import { RETAIL_CATALOG } from "./retail-catalog";

const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const cache = new Map<string, { at: number; logo: { body: Buffer; type: string } | null }>();
const sites = new Map(RETAIL_CATALOG.map((r) => [new URL(r.website).hostname, r.website]));
const MISS_MS = 10 * 60 * 1000;

function publicHttp(url: string) {
  try {
    const host = new URL(url).hostname.toLowerCase();
    if (host === "localhost" || host.endsWith(".local") || host === "127.0.0.1" || host === "::1") return false;
    if (/^(10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[0-1])\.)/.test(host)) return false;
    return true;
  } catch {
    return false;
  }
}

async function get(url: string, ms = 6000) {
  if (!url.startsWith("data:") && !publicHttp(url)) return null;
  const res = await fetch(url, { headers: { "User-Agent": UA, Accept: "*/*" }, redirect: "follow", signal: AbortSignal.timeout(ms) });
  if (!res.ok) return null;
  if (!publicHttp(res.url)) return null;
  const body = Buffer.from(await res.arrayBuffer());
  return body.length ? { body, type: res.headers.get("content-type") || "image/png", url: res.url } : null;
}

function abs(href: string, base: string) {
  const clean = href.replace(/&amp;/g, "&").trim();
  if (/^data:image\//i.test(clean)) return clean;
  try {
    const url = new URL(clean, base).href;
    return /^https?:/i.test(url) ? url : null;
  } catch {
    return null;
  }
}

function iconHrefs(html: string, base: string) {
  const found: { href: string; score: number }[] = [];
  for (const tag of html.match(/<link\b[^>]*>/gi) ?? []) {
    if (!/rel=["'][^"']*icon/i.test(tag)) continue;
    const href = tag.match(/href=["']([^"']+)/i)?.[1];
    const url = href ? abs(href, base) : null;
    if (!url) continue;
    const size = Number(tag.match(/sizes=["'](\d+)/i)?.[1] ?? 0);
    found.push({ href: url, score: (/apple-touch-icon/i.test(tag) ? 200 : 0) + size });
  }
  return found.sort((a, b) => b.score - a.score).map((x) => x.href);
}

function logoHrefs(html: string, base: string) {
  const found: string[] = [];
  const tags = html.match(/<img\b[^>]*>/gi) ?? [];
  for (const tag of tags) {
    if (!/logo|itemprop=["']logo["']/i.test(tag)) continue;
    const href = tag.match(/\bsrc=["']([^"']+)/i)?.[1];
    const url = href ? abs(href, base) : null;
    if (url) found.push(url);
  }
  if (!found.length) {
    for (const tag of tags.slice(0, 4)) {
      const alt = tag.match(/\balt=["']([^"']+)/i)?.[1]?.trim();
      const href = tag.match(/\bsrc=["']([^"']+)/i)?.[1];
      const url = href ? abs(href, base) : null;
      if (url && alt) found.push(url);
    }
  }
  return found;
}

async function imageAt(url: string) {
  if (url.startsWith("data:image/")) {
    const hit = url.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/i);
    if (!hit) return null;
    const body = Buffer.from(hit[2], "base64");
    return body.length ? { body, type: hit[1], url } : null;
  }
  const icon = await get(url).catch(() => null);
  if (!icon) return null;
  if (icon.type.startsWith("image/") || /\.(ico|png|jpe?g|webp|svg|gif)(\?|$)/i.test(url)) return icon;
  return null;
}

async function fromSite(website: string) {
  const page = await get(website, 8000).catch(() => null);
  const html = page && (page.type.includes("html") || page.body.subarray(0, 64).toString("utf8").includes("<")) ? page.body.toString("utf8") : "";
  if (page && html) {
    for (const href of [...iconHrefs(html, page.url), ...logoHrefs(html, page.url)].slice(0, 6)) {
      const icon = await imageAt(href);
      if (icon) return icon;
    }
  }
  const origin = new URL(website).origin;
  for (const path of ["/apple-touch-icon.png", "/favicon.ico", "/favicon.png"]) {
    const icon = await imageAt(`${origin}${path}`);
    if (icon) return icon;
  }
  return null;
}

async function fromGoogle(host: string) {
  const icon = await get(`https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=128`).catch(() => null);
  if (!icon) return null;
  const missing = await get("https://www.google.com/s2/favicons?domain=no-such-retailer-logo.invalid&sz=128").catch(() => null);
  if (missing && missing.body.equals(icon.body)) return null;
  return icon;
}

async function fromUnavatar(host: string) {
  return imageAt(`https://unavatar.io/${encodeURIComponent(host)}?fallback=false`);
}

/** Logo bytes for a catalog retailer host. Null when the store has no usable icon. */
export async function retailerLogo(host: string) {
  const website = sites.get(host);
  if (!website) return null;
  const hit = cache.get(host);
  if (hit && (hit.logo || Date.now() - hit.at < MISS_MS)) return hit.logo;
  const logo = (await fromGoogle(host)) ?? (await fromSite(website)) ?? (await fromUnavatar(host));
  const stored = logo ? { body: logo.body, type: logo.type.startsWith("image/") ? logo.type : "image/x-icon" } : null;
  cache.set(host, { at: Date.now(), logo: stored });
  return stored;
}
