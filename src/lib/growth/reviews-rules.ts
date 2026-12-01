/**
 * Customer reviews as Kaviar finds them. From the brand's own store they may be quoted word for word — the brand published them; from the
 * public web (Trustpilot, Reddit, Amazon…) they lend an ad their point, said in the ad's own words, because quoting them needs the
 * site's and the reviewer's permission. Pure (tested).
 */
/** `kind` "need": not a review of this brand but a need competitors' buyers voiced — the ad answers it and never names who said it. */
export type Quote = { text: string; source: string; url?: string | null; stars?: number | null; quotable: boolean; kind?: "review" | "need" };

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
