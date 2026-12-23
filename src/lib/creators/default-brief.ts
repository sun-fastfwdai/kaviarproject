/**
 * The campaign brief and the agreement a creator signs, in the shape Seedling
 * starts a campaign from. Gifted work posts on the creator's account and the
 * brand may repost it. Paid work includes two revisions, approval, and a
 * 12-month licence for ads.
 */

export type BriefOffer = "gifted" | "paid" | "paid_affiliate" | "";

const FORMATS = "Routine integration, first impression, texture demo, before-and-after style update, talking head skincare review";

/** The brief card Kay & Co shows, in order. */
export const BRIEF_LABELS = ["Brand", "Platforms", "Deliverables", "Compensation", "Posting", "Content due", "Content formats", "Revisions", "Approval before posting", "Product shipping", "Ships to", "Disclosure"] as const;

export function parseBrief(text: string): Record<string, string> | null {
  const out: Record<string, string> = {};
  for (const line of text.split("\n")) {
    const match = /^([^:\n]+):\s*(.*)$/.exec(line);
    if (match && (BRIEF_LABELS as readonly string[]).includes(match[1].trim())) out[match[1].trim()] = match[2];
  }
  return out.Deliverables || out.Brand ? out : null;
}

export function serializeBrief(fields: Record<string, string>): string {
  return BRIEF_LABELS.filter((label) => fields[label]?.trim()).map((label) => `${label}: ${fields[label].trim()}`).join("\n");
}

const money = (n: number | null) => (n ? `$${n.toLocaleString("en-US")}` : "");

const giftedOf = (offer: BriefOffer) => offer !== "paid" && offer !== "paid_affiliate";

export function defaultBrief(v: { brand: string; product: string; budget: number | null; weeks: number; offer: BriefOffer; fee: number | null }): string {
  const gifted = giftedOf(v.offer);
  const fee = money(v.fee);
  const compensation = gifted
    ? "The product, free. No posting fee."
    : v.offer === "paid_affiliate"
      ? `A ${fee || "posting"} fee, plus the product and commission on the sales you drive.`
      : `A ${fee || "posting"} fee, plus the product.`;
  const lines: [string, string][] = [
    ["Brand", v.brand],
    ["Platforms", "TikTok"],
    ["Deliverables", "1 TikTok short-form video"],
    ["Compensation", compensation],
    ["Posting", "Post on your own TikTok account."],
    ["Content due", "14 days after you receive the product"],
    ["Content formats", FORMATS],
    ["Revisions", gifted ? "None" : "2"],
    ["Approval before posting", gifted ? "Not required" : "Yes"],
    ["Product shipping", "We ship the product to you. The signup form asks where to send it."],
    ["Ships to", "US"],
    ["Disclosure", gifted
      ? "Put #ad in the visible part of your caption, not behind \"more\", and switch on your platform's branded-content setting. You receive free product for this collaboration, not payment."
      : "Put #ad in the visible part of your caption, not behind \"more\", and switch on your platform's branded-content setting."],
  ];
  return lines.map(([label, value]) => `${label}: ${value}`).join("\n");
}

/** What a starter agreement knows about the campaign. Anything left out falls back to the Kay & Co defaults. */
export type AgreementTerms = {
  brand: string; offer: BriefOffer; product?: string; fee?: number | null; currency?: string;
  deliverables?: { label: string; seconds: number; ratio: string }[]; raw?: boolean;
  usage?: "organic" | "ads"; usageDays?: number | null; due?: string | null; ships?: boolean; extra?: string;
};

const dueDate = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });

/** The agreement a creator signs, written from the campaign's own terms so it says what the brief says. One "Label: text" paragraph per term. */
export function defaultAgreement(v: AgreementTerms): { title: string; body: string } {
  const gifted = giftedOf(v.offer);
  const brand = v.brand.trim() || "the brand";
  const product = v.product?.trim() || "the product";
  const ships = v.ships ?? true;
  const fee = v.fee ? new Intl.NumberFormat("en-US", { style: "currency", currency: v.currency || "USD", maximumFractionDigits: 0 }).format(v.fee) : "";
  const made = v.deliverables?.length
    ? v.deliverables.map((d) => `1 ${d.label.trim().toLowerCase() || "video"} (${d.seconds}s, ${d.ratio})`).join(", ")
    : "1 TikTok short-form video";
  const many = (v.deliverables?.length ?? 1) > 1, it = many ? "the videos" : "the video";
  const ads = (v.usage ?? "ads") === "ads";
  const days = v.usageDays ?? (gifted ? null : 365);
  const span = days ? ` for ${days === 365 ? "12 months" : `${days} days`} from first use` : "";
  const get = gifted
    ? `${product}, free. This is a gifted collaboration, so there is no fee.`
    : v.offer === "paid_affiliate"
      ? `A ${fee || "posting"} fee, plus ${product} and commission on the sales you drive.`
      : `A ${fee || "posting"} fee, plus ${product}.`;
  const post = gifted
    ? `Upload ${it} in your portal. Once ${brand} approves ${many ? "them" : "it"}, post on your own account and send us the link to the live post.`
    : `Upload ${it} in your portal. ${brand} approves ${many ? "them" : "it"} before ${many ? "they go" : "it goes"} live, with up to two rounds of changes. Then post on your own account and send us the link to the live post.`;
  const lines: [string, string][] = [
    ["The work", `${made}${v.raw ? " plus the raw footage" : ""} for ${brand}, filmed the way the brief asks. It must be your own original work and follow your platform's rules. If it doesn't, we may ask you to fix or remove it.`],
    ["What you get", get],
    ...(ships ? [["Shipping", `We ship ${product} to the address you give us. You keep it.`] as [string, string]] : []),
    ["Deadline", v.due ? `${many ? "The videos are" : "The video is"} due ${dueDate(v.due)}.` : ships ? `${many ? "The videos are" : "The video is"} due 14 days after ${product} arrives. We check in after a week.` : `${many ? "The videos are" : "The video is"} due 14 days after you agree.`],
    ["Your post", post],
    ["Usage", `${brand} may use ${it} ${ads ? "in ads and on its own social accounts" : "on its own social accounts"}${span}.`],
    ["Edits", `${brand} may cut, caption, resize and make new versions of ${it}, including with AI tools, as long as they stay true to what you said. Nobody may copy your face or voice without your separate written consent.`],
    ["Disclosure", `Put #ad in the visible part of your caption, not behind "more", and switch on your platform's branded-content setting.${gifted ? " Say you got the product free." : ""}`],
    ["Ownership", `You keep ownership of ${it}. You give ${brand} and Kaviar a worldwide, royalty-free licence for the uses above${span ? ", which ends after that time unless you agree to extend it" : ""}.`],
    ["Changing your mind", ships ? `Tell us before we ship and you can step out, with no penalty.` : `Tell us before you start filming and you can step out, with no penalty.`],
  ];
  const extra = (v.extra ?? "").split("\n").map((l) => l.trim()).filter(Boolean);
  return { title: "Usage rights", body: [...lines.map(([label, text]) => `${label}: ${text}`), ...extra].join("\n\n") };
}
