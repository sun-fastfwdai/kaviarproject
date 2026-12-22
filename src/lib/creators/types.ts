/**
 * Creators: a competitor ad becomes a brief, the brief goes to creators, they send back videos. These shapes are shared by the admin
 * screens and the creator portal; nothing here touches the server.
 */

/** The ad a brief is modelled on. Its pictures and videos are shown from where they live — never copied into Kaviar. */
export type RefAd = {
  id: string; fid?: string | null; brand: string; text: string; headline: string | null; cta: string | null;
  format: "image" | "video" | "carousel" | "other"; image: string | null; video: string | null; transcript: string | null;
  days: number | null; live: boolean; platforms: string[]; link: string | null;
  kinds: string[]; // what kind of ad it is: Testimonial, Before & after, UGC…
  hook: string | null; // the first thing it says or shows
  source: "live" | "library" | "sample" | "tiktok";
  stats?: { views: number | null; likes: number | null; posted?: string | null } | null; // a TikTok video's own counts, and when it was posted (ISO)
  lang?: string | null; // a TikTok video's spoken language, "en" for English
  script?: boolean; // TikTok has a caption script for this video
  tone?: string; // a sample ad has no picture: its tile is drawn in this colour
  read?: AdRead | null; // how the ad library reads the ad
};
/**
 * What makes two ads the same creative: the same video or picture file, or a video that says the same words. Advertisers run one
 * creative as several ads, and the ad library lists some ads twice, so a list is shown through uniqueAds.
 */
export function adKeys(a: Pick<RefAd, "id" | "image" | "video" | "transcript">): string[] {
  const file = (u: string) => u.split(/[?#]/)[0];
  const said = (a.transcript ?? "").replace(/^\s*\d+(?:\.\d+)?s:\s*/gm, "").toLowerCase().replace(/[^a-z0-9]+/g, "");
  return [`id:${a.id}`, ...(a.video ? [`v:${file(a.video)}`] : []), ...(a.image ? [`i:${file(a.image)}`] : []), ...(said.length >= 80 ? [`t:${said.slice(0, 160)}`] : [])];
}
/** The ads with repeats taken out, the first of each kept. Pass the keys of ads already on screen to leave those out too. */
export function uniqueAds<T extends Pick<RefAd, "id" | "image" | "video" | "transcript">>(ads: T[], seen: Set<string> = new Set()): T[] {
  return ads.filter((a) => {
    const keys = adKeys(a);
    if (keys.some((k) => seen.has(k))) return false;
    for (const k of keys) seen.add(k);
    return true;
  });
}
/** The ad library's own reading of an ad: a reading, not a measurement. Remy writes the brief with it. */
export type AdRead = { emotions: string[]; persona: string | null; targeting: string | null; category: string | null; niches: string[]; productAt: number | null; seconds: number | null };

export type Shot = { scene: string; see: string; say: string; text: string; seconds: number };
export type Deliverable = { label: string; seconds: number; ratio: "9:16" | "1:1" | "16:9" };
export type BriefBody = {
  product: { name: string; image: string | null } | null;
  goal: string; angle: string;
  keep?: string[]; // what to keep from the reference ad: the two or three things that make it work
  hooks: string[]; shots: Shot[]; dos: string[]; donts: string[];
  deliverables: Deliverable[]; // one upload slot each
  raw: boolean; // the creator also sends the raw footage
  caption: string;
};
export type BriefTerms = { fee: number | null; currency: string; due: string | null; usage: "organic" | "ads"; usageDays: number | null; ships: boolean; extra?: string }; // extra: the team's own agreement terms, one a line

export type SendStatus = "sent" | "opened" | "accepted" | "declined" | "submitted" | "changes" | "approved";
export type SendEvent = { at: string; kind: SendStatus | "reminder" | "resubmitted" | "signed" | "shipped" | "delivered" | "updated"; note?: string };

/** The product sent to a creator. Kaviar doesn't read carriers: the team sets where it is, and the creator can say it arrived. */
export type ShipStatus = "preparing" | "shipped" | "delivered";
export type Shipping = { status: ShipStatus; carrier: string | null; tracking: string | null; shippedAt: string | null; deliveredAt: string | null };
export const SHIP: Record<ShipStatus, { label: string; tone: "" | "blue" | "green" }> = { preparing: { label: "Preparing", tone: "" }, shipped: { label: "Shipped", tone: "blue" }, delivered: { label: "Delivered", tone: "green" } };
export const CARRIERS = ["UPS", "USPS", "FedEx", "DHL", "Other"] as const;
/** The carrier's own tracking page for a parcel, when the carrier is one we know. */
export function trackUrl(carrier: string | null, tracking: string | null): string | null {
  const n = (tracking ?? "").replace(/\s+/g, "");
  if (!n) return null;
  const q = encodeURIComponent(n);
  return carrier === "UPS" ? `https://www.ups.com/track?tracknum=${q}` : carrier === "USPS" ? `https://tools.usps.com/go/TrackConfirmAction?tLabels=${q}`
    : carrier === "FedEx" ? `https://www.fedex.com/fedextrack/?trknbr=${q}` : carrier === "DHL" ? `https://www.dhl.com/en/express/tracking.html?AWB=${q}` : null;
}

/** What a creator signed when they accepted: the terms as they stood that day, their typed name, and when. */
export type Agreement = { name: string; at: string; lines: string[]; ip: string | null };

/** Where a shared agreement lives. Ones without an area are what a creator agrees to before the campaign opens. */
export type AgreementArea = "people" | "ops" | "content" | "performance";
/** Terms the team writes on a creator campaign. `at` is set only on the copy a creator signed. */
export type CampaignAgreement = { id: string; title: string; body: string; area?: AgreementArea; at?: string };
/** One assigned creator and the agreements they have signed, including an older wording. */
export type AgreementSigner = { id: string; name: string; signed: { id: string; title: string; body: string; at: string | null; stale: boolean; by: string }[] };
/** True when the creator has agreed to the campaign-opening agreements as they stand now. Shared agreements on a tab do not keep the campaign closed. */
export function agreementsCovered(current: CampaignAgreement[], signed: { items: CampaignAgreement[] } | null): boolean {
  const gate = current.filter((item) => !item.area);
  if (!gate.length) return true;
  if (!signed) return false;
  const have = new Map(signed.items.filter((item) => !item.area).map((item) => [item.id, item.body]));
  return gate.every((item) => have.get(item.id) === item.body);
}
const longDate = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
/** The agreement for a brief, built from its terms; the team's own extra terms come last. */
export function agreementLines(brand: string, title: string, body: BriefBody, terms: BriefTerms, fee: number | null): string[] {
  const pay = fee == null ? null : new Intl.NumberFormat("en-US", { style: "currency", currency: terms.currency, maximumFractionDigits: 0 }).format(fee);
  const videos = body.deliverables.map((d) => `${d.label} (${d.seconds}s, ${d.ratio})`).join(", "), many = body.deliverables.length > 1;
  return [
    `Work: ${videos || "one video"} for ${brand}, following the brief “${title}”${body.raw ? ", plus the raw footage" : ""}.`,
    terms.due ? `Due: ${longDate(terms.due)}.` : "",
    pay ? `Fee: ${pay}, for the approved ${body.deliverables.length > 1 ? "videos" : "video"}.` : "",
    `Use: ${brand} may use the ${body.deliverables.length > 1 ? "videos" : "video"} ${terms.usage === "ads" ? "in ads and on its social accounts" : "on its social accounts"}${terms.usageDays ? ` for ${terms.usageDays} days` : ""}.`,
    `Edits: ${brand} may edit the ${many ? "videos" : "video"} and make versions of ${many ? "them" : "it"} for the uses above, including with AI tools (new cuts, lengths, captions, music, formats). Each version stays true to the product and the idea of this brief, and never shows you saying something you didn’t say.`,
    terms.ships ? "Product: sent to you free, to film with." : "",
    ...(terms.extra ?? "").split("\n").map((l) => l.trim()),
  ].filter(Boolean);
}
export type UploadStatus = "review" | "changes" | "approved";
export type UploadNote = { at: string; t: number | null; text: string; by: string }; // t: where in the video, in seconds

/** Where a brief stands, from its creators: nobody yet, sent, someone is shooting, something to review, all approved. */
export type Stage = "draft" | "sent" | "shooting" | "review" | "approved";
export const STAGES: { key: Stage; label: string; dot: string; color: string }[] = [
  { key: "draft", label: "Draft", dot: "#D9D6D1", color: "var(--ink-3)" },
  { key: "sent", label: "Sent", dot: "#4C7BD9", color: "var(--blue)" },
  { key: "shooting", label: "Shooting", dot: "#8B6FD9", color: "#5B45A8" },
  { key: "review", label: "In review", dot: "#E9B949", color: "var(--amber)" },
  { key: "approved", label: "Approved", dot: "#34C77B", color: "var(--green)" },
];
export function stageOf(statuses: SendStatus[]): Stage {
  const live = statuses.filter((s) => s !== "declined");
  if (!live.length) return statuses.length ? "sent" : "draft";
  if (live.some((s) => s === "submitted")) return "review";
  if (live.every((s) => s === "approved")) return "approved";
  if (live.some((s) => s === "accepted" || s === "changes" || s === "approved")) return "shooting";
  return "sent";
}

export const SEND: Record<SendStatus, { label: string; tone: "" | "green" | "amber" | "red" | "blue" }> = {
  sent: { label: "Sent", tone: "" }, opened: { label: "Opened", tone: "blue" }, accepted: { label: "Shooting", tone: "blue" }, declined: { label: "Declined", tone: "red" },
  submitted: { label: "To review", tone: "amber" }, changes: { label: "Changes asked", tone: "amber" }, approved: { label: "Approved", tone: "green" },
};
/** The steps a creator goes through, in order — the progress line on a brief. */
export const STEPS: { key: SendStatus; label: string }[] = [
  { key: "sent", label: "Sent" }, { key: "opened", label: "Opened" }, { key: "accepted", label: "Accepted" }, { key: "submitted", label: "Submitted" }, { key: "approved", label: "Approved" },
];
export const stepIndex = (s: SendStatus) => (s === "declined" ? 1 : s === "changes" ? 3 : STEPS.findIndex((x) => x.key === s));

export const BOARDS = ["Problem–Solution", "Before & After", "Product Demo", "Testimonial"] as const;
/** The board an ad most likely belongs on, from what kind of ad it is. */
export function boardFor(kinds: string[]): (typeof BOARDS)[number] {
  const k = kinds.join(" ").toLowerCase();
  if (/before/.test(k)) return "Before & After";
  if (/testimonial|review|ugc/.test(k)) return "Testimonial";
  if (/feature|demo|unboxing|how|tutorial/.test(k)) return "Product Demo";
  return "Problem–Solution";
}

export type Handle = { platform: string; handle: string; followers: number | null };
export const followersShort = (n: number | null | undefined) => (n == null || n < 0 ? "—" : n >= 1e9 ? `${(n / 1e9).toFixed(1).replace(/\.0$/, "")}B` : n >= 1e6 ? `${(n / 1e6).toFixed(1).replace(/\.0$/, "")}M` : n >= 1e3 ? `${(n / 1e3).toFixed(n >= 1e4 ? 0 : 1).replace(/\.0$/, "")}K` : String(n));
/** A creator email shown to the team: the first two letters, then stars. `monica@x.com` reads `mo***`. */
export const maskEmail = (email: string) => { const head = [...(email.trim().split("@")[0] ?? "")].slice(0, 2).join(""); return head ? `${head}***` : "***"; };
export const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
