import "server-only";
import { z } from "zod";
import { ask } from "../ai/client";
import { listProducts } from "../portal/products";
import type { Brand } from "../queries/brands";
import type { BriefBody, BriefTerms, RefAd } from "./types";

/**
 * A creator brief from one competitor ad: Remy keeps what makes the ad work — how it opens, what it shows, in what order — and rewrites
 * it for this brand's product in the brand's own voice. The creator films from it, so every line is something a person can shoot.
 */
const Out = z.object({
  title: z.string(), product: z.string(), goal: z.string(), angle: z.string(), keep: z.array(z.string()).min(2).max(3),
  hooks: z.array(z.string()).min(3).max(3),
  shots: z.array(z.object({ scene: z.string(), see: z.string(), say: z.string(), text: z.string(), seconds: z.number() })).min(3).max(7),
  dos: z.array(z.string()).min(2).max(5), donts: z.array(z.string()).min(2).max(5), caption: z.string(),
});

const field = (b: Brand, k: string) => { const v = b.onboarding?.profile?.[k] as { value?: unknown } | undefined; return typeof v?.value === "string" ? v.value : Array.isArray(v?.value) ? v.value.join(", ") : null; };

/** What the ad library itself says about the ad — its content type, the feelings it plays on, who is in it, when the product shows. */
function reading(ad: RefAd): string {
  const r = ad.read;
  if (!r) return "";
  const at = (n: number) => `${Math.floor(n / 60)}:${String(Math.floor(n % 60)).padStart(2, "0")}`;
  const lines = [
    ad.kinds.length ? `Kind of content: ${ad.kinds.join(", ")}` : null, r.emotions.length ? `Feelings it plays on: ${r.emotions.join(", ")}` : null, r.persona ? `Person on camera: ${r.persona}` : null,
    r.targeting ? `Who it speaks to: ${r.targeting}` : null, r.category ? `Product category: ${r.category}` : null,
    r.seconds ? `Video length: ${Math.round(r.seconds)} seconds` : null, r.productAt != null ? `Product first mentioned at ${at(r.productAt)}` : null,
  ].filter(Boolean);
  return lines.length ? `\n\nThe ad library's reading of this ad (a reading, not a measurement):\n${lines.join("\n")}\nKeep the shot list close to the reference's length, and bring the product in no later than the reference does.` : "";
}

export const defaultTerms = (currency: string): BriefTerms => ({ fee: null, currency, due: null, usage: "ads", usageDays: 90, ships: true });

export async function writeBrief(brand: Brand, ad: RefAd, productName?: string | null): Promise<{ title: string; body: BriefBody }> {
  const products = await listProducts(brand.id).catch(() => []);
  const names = [...new Set(products.map((p) => p.name))].slice(0, 20);
  const pick = (n: string | null | undefined) => products.find((p) => p.name.toLowerCase() === (n ?? "").toLowerCase()) ?? null;
  const voice = [["Tone of voice", field(brand, "tone")], ["Positioning", field(brand, "positioning")], ["Audience", field(brand, "audience")]].filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join("\n");
  const r = await ask("remy", {
    system: `You are Remy, Kaviar's creative director. You write a filming brief for a content creator (UGC), modelled on one reference: a competitor ad that has run a long time, or a TikTok video a lot of people watched.
Keep what makes it work: the kind of opening, the order of beats, the proof it shows. Change everything else: the product, the words, the claims are this brand's own. Never reuse the reference's sentences, name or product.
Write for one person filming alone on a phone, vertical 9:16. Plain words. No jargon, no hashtags, no emoji.
- title: 3 to 6 words naming the idea, e.g. "Three-week skin diary".
- product: the one product from the brand's list this fits best, spelled exactly as listed. If the list is empty, leave it empty and write "the product" in the shots.
- goal: one sentence — what a viewer should do or believe after watching.
- angle: one sentence — the idea of the video.
- keep: the 2 or 3 things that make the reference ad work and must survive in this video, each under 14 words and something a creator can do: how it opens, when the product first shows, the proof it gives, the pace. Use the ad library's reading where it helps.
- hooks: 3 different opening lines for the first 3 seconds, each under 12 words, said to camera.
- shots: 4 to 6 shots in order. scene: 2–4 words. see: what the camera shows. say: the words spoken (can be empty). text: short on-screen text (can be empty). seconds: how long. The total is 20 to 35 seconds.
- dos: 3 or 4 things that make it work (light, framing, honesty, showing the product in use).
- donts: 3 or 4 things to avoid. Always include: no medical or cure claims, and no naming other brands.
- caption: a one-line caption the brand can post with it.
Only say what the brand's own material supports. If you don't know a fact about the product, write the shot so the creator shows their own experience instead of a claim.`,
    content: `Brand: ${brand.name}${brand.category ? ` (${brand.category})` : ""}\n${voice || "No brand voice on file — keep it warm and direct."}\nProducts: ${names.length ? names.join("; ") : "none listed yet"}${productName ? `\nUse this product: ${productName}` : ""}

${ad.source === "tiktok" ? `The reference, a TikTok video by ${ad.brand}${ad.stats?.views != null ? `, ${ad.stats.views.toLocaleString("en-US")} views` : ""}${ad.stats?.likes != null ? `, ${ad.stats.likes.toLocaleString("en-US")} likes` : ""}` : `The competitor ad (${ad.format}, ${ad.days != null ? `running ${ad.days} days` : "running time unknown"}${ad.kinds.length ? `, ${ad.kinds.join(" + ")}` : ""})`}:
Opening: ${ad.hook ?? "—"}
What it says:\n${ad.transcript ?? "(no transcript)"}
Caption: ${ad.text || "—"}${reading(ad)}`,
    schema: Out, maxTokens: 3000,
  });
  const p = pick(productName) ?? pick(r?.product) ?? null;
  // Only a product the brand really has, or one the team typed: never a product the model made up.
  const product = p ? { name: p.name, image: p.image } : productName ? { name: productName, image: null } : null;
  const deliverables: BriefBody["deliverables"] = [{ label: "Finished video", seconds: 30, ratio: "9:16" }];
  if (r) {
    const total = r.shots.reduce((n, s) => n + (s.seconds || 0), 0);
    deliverables[0].seconds = Math.min(60, Math.max(15, Math.round(total / 5) * 5 || 30));
    return { title: r.title.slice(0, 80), body: { product, goal: r.goal, angle: r.angle, keep: r.keep.map((k) => k.trim()).filter(Boolean).slice(0, 3), hooks: r.hooks, shots: r.shots.map((s) => ({ ...s, seconds: Math.max(1, Math.round(s.seconds)) })), dos: r.dos, donts: r.donts, deliverables, raw: false, caption: r.caption } };
  }
  // No model: the ad's own beats as a skeleton to fill in by hand.
  const beats = (ad.transcript ?? "").split("\n").map((l) => l.replace(/^[\d.]+s:\s*/, "").trim()).filter(Boolean).slice(0, 5);
  return {
    title: `${ad.kinds[0] ?? "Creator"} video`,
    body: {
      product, goal: `Show why ${product?.name ?? brand.name} is worth trying.`, angle: ad.kinds.length ? `A ${ad.kinds[0].toLowerCase()} video, filmed on a phone.` : "A short, honest video filmed on a phone.",
      hooks: ["", "", ""], shots: (beats.length ? beats : ["Open", "Show the product", "Show the result"]).map((_, i) => ({ scene: `Shot ${i + 1}`, see: "", say: "", text: "", seconds: 5 })),
      dos: ["Film by a window, in daylight", "Show the product in your hand and in use"], donts: ["No medical or cure claims", "Don’t name other brands"], deliverables, raw: false, caption: "",
    },
  };
}
