/**
 * Customer reviews as Kaviar finds them. From the brand's own store they may be quoted word for word — the brand published them; from the
 * public web (Trustpilot, Reddit, Amazon…) they lend an ad their point, said in the ad's own words, because quoting them needs the
 * site's and the reviewer's permission. Pure (tested).
 */
/** `kind` "need": not a review of this brand but a need competitors' buyers voiced — the ad answers it and never names who said it. */
export type Quote = { text: string; source: string; url?: string | null; stars?: number | null; quotable: boolean; kind?: "review" | "need" };

/** Where a customer review was found. Social is Instagram, Reddit, YouTube, and the other public networks. */
export type ReviewChannel = "store" | "amazon" | "tiktok" | "social" | "web";
export type CustomerReview = { text: string; source: string; url: string | null; stars: number | null; channel: ReviewChannel };

/** The place a review belongs, from its source name and the page it came from. */
export function channelOf(source: string, url?: string | null): ReviewChannel {
  const s = `${source} ${url ?? ""}`.toLowerCase();
  if (/amazon\.|amzn\.to|amzn\.com/.test(s)) return "amazon";
  if (/tiktok/.test(s)) return "tiktok";
  if (/instagram|reddit|youtube|youtu\.be|facebook|threads\.net|(?:^|[^a-z])x\.com|twitter|pinterest/.test(s)) return "social";
  if (/your store|judge\.me|yotpo|okendo|loox|stamped|shopify product|reviews\.io|klaviyo/.test(s)) return "store";
  return "web";
}

/** A short name for the site a review was read from. */
export function sourceName(url: string): string {
  try {
    const h = new URL(url).hostname.replace(/^www\./, "");
    if (/amazon\.|amzn\./.test(h)) return "Amazon";
    if (/tiktok\.com/.test(h)) return "TikTok";
    if (/instagram\.com/.test(h)) return "Instagram";
    if (/reddit\.com/.test(h)) return "Reddit";
    if (/youtube\.com|youtu\.be/.test(h)) return "YouTube";
    if (/facebook\.com/.test(h)) return "Facebook";
    if (/trustpilot/.test(h)) return "Trustpilot";
    if (/sephora/.test(h)) return "Sephora";
    if (/ulta/.test(h)) return "Ulta";
    return h;
  } catch {
    return "The web";
  }
}

const strip = (s: string) => s.replace(/<br\s*\/?>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, "\"").replace(/&#39;|&#x27;|&rsquo;/g, "’").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\s+/g, " ").trim();
const APPS: [RegExp, string][] = [[/judge\.me|jdgm-/i, "Judge.me"], [/yotpo/i, "Yotpo"], [/okendo/i, "Okendo"], [/loox/i, "Loox"], [/stamped\.io|stamped-/i, "Stamped"], [/reviews\.io|reviewsio/i, "REVIEWS.io"], [/spr-review|productreviews\.shopifycdn/i, "Shopify Product Reviews"], [/klaviyo.*review|kl-review/i, "Klaviyo Reviews"]];
const BODIES = [/class="[^"]*jdgm-rev__body[^"]*"[^>]*>([\s\S]*?)<\/div>/gi, /class="[^"]*spr-review-content-body[^"]*"[^>]*>([\s\S]*?)<\/p>/gi, /class="[^"]*oke-reviewContent-body[^"]*"[^>]*>([\s\S]*?)<\/div>/gi,
  /class="[^"]*stamped-review-content-body[^"]*"[^>]*>([\s\S]*?)<\/p>/gi, /class="[^"]*content-review[^"]*"[^>]*>([\s\S]*?)<\/div>/gi];

/** The reviews a product page shows: its schema.org review data first (most review apps publish it), else the review app's own markup. */
export function parseReviews(html: string): { reviews: Quote[]; app: string | null } {
  const app = APPS.find(([re]) => re.test(html))?.[1] ?? null, source = `Your store${app ? ` · ${app}` : ""}`;
  const out: Quote[] = [];
  const add = (t: unknown, stars?: unknown) => {
    const text = strip(String(t ?? "")).slice(0, 400);
    if (text.length >= 12 && !out.some((x) => x.text.toLowerCase() === text.toLowerCase())) out.push({ text, source, stars: Number(stars) > 0 ? Math.min(5, Number(stars)) : null, quotable: true });
  };
  const walk = (v: unknown) => {
    if (Array.isArray(v)) { v.forEach(walk); return; }
    if (!v || typeof v !== "object") return;
    const o = v as Record<string, unknown>;
    if (typeof o.reviewBody === "string") add(o.reviewBody, (o.reviewRating as { ratingValue?: unknown } | undefined)?.ratingValue);
    for (const k of Object.keys(o)) if (typeof o[k] === "object") walk(o[k]);
  };
  for (const m of html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) { try { walk(JSON.parse(m[1])); } catch { /* a broken block is skipped */ } }
  if (!out.length) for (const re of BODIES) for (const m of html.matchAll(re)) add(m[1]);
  return { reviews: out.slice(0, 30), app };
}
