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

/** The agreement a creator reads, written from the same terms as the brief. */
export function defaultAgreement(v: { brand: string; offer: BriefOffer }): { title: string; body: string } {
  const gifted = giftedOf(v.offer);
  const brand = v.brand.trim() || "the brand";
  const posting = gifted
    ? "Post on your own account. No revision round is included. The brand does not approve the content before it goes live."
    : "Post on your own account. Two revision rounds are included. The brand approves the content before it goes live.";
  const pay = gifted ? "The product, free. No posting fee." : "A posting fee, plus the product.";
  const usage = gifted
    ? `You keep ownership of your video. You post it on your account. The brand can repost it on their own channels. You grant Kaviar and ${brand} a worldwide, royalty-free licence to use, edit, reproduce and distribute it, in organic social, their own websites and paid advertising, including your platform's branded-content tools. Nothing here lets either of us present your video in a way that misrepresents what you actually said about the product.`
    : `You keep ownership of your video. The brand can use it in paid ads for 12 months from first use. You grant Kaviar and ${brand} a worldwide, royalty-free licence to use, edit, reproduce and distribute it for those 12 months, in organic social, their own websites and paid advertising, including your platform's branded-content tools. After 12 months that licence ends unless you agree to extend it. Nothing here lets either of us present your video in a way that misrepresents what you actually said about the product.`;
  const disclosure = gifted
    ? "Put #ad in the visible part of your caption, not behind \"more\", and switch on your platform's branded-content setting. You receive free product for this collaboration, not payment."
    : "Put #ad in the visible part of your caption, not behind \"more\", and switch on your platform's branded-content setting.";
  return {
    title: "Usage rights",
    body: [
      "1 TikTok short-form video. The video must be your own original work and follow your platform's rules. If a video breaches these guidelines we may ask you to correct or remove it, and it will not earn.",
      posting,
      `Make one of: ${FORMATS}.`,
      pay,
      "We ship the product to you. Content is due 14 days after you receive the product.",
      usage,
      disclosure,
    ].join("\n\n"),
  };
}
