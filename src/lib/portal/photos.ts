import "server-only";
import { createHash } from "node:crypto";
import { z } from "zod";
import { ask, type Block } from "../ai/client";
import { fetchPublic } from "../ai/site";
import { imageSize } from "../assets/image";

/**
 * The website's photos worth keeping for ads: downloaded and measured first (no small images, thin bars or repeats), then Cleo looks
 * at them and keeps only product and brand photos — not placeholders, logos, text banners, offices or buildings.
 */
export async function pickPhotos(brand: string, found: { url: string; w: number | null; h: number | null }[]): Promise<string[]> {
  const urls = [...new Set(found.filter((i) => i.w == null || i.w >= 500).map((i) => i.url))].filter((u) => !/\.svg(\?|$)|logo|icon|sprite|default_profile|avatar|placeholder|blank|spacer/i.test(u)).slice(0, 24);
  const seen = new Set<string>();
  const ok = (await Promise.all(urls.map(async (url) => {
    const res = await fetchPublic(url, 10_000, "image/*").catch(() => null);
    const mime = res?.headers.get("content-type")?.split(";")[0] ?? "";
    if (!res?.ok || !/^image\/(jpeg|png|webp)$/.test(mime)) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    const { width = 0, height = 0 } = imageSize(buf);
    if (buf.length > 3.5 * 1024 * 1024 || width < 500 || height < 400 || width / height > 3 || height / width > 3) return null;
    const key = createHash("sha1").update(buf).digest("hex");
    if (seen.has(key)) return null;
    seen.add(key);
    return { url, mime, data: buf.toString("base64") };
  }))).filter((x): x is { url: string; mime: string; data: string } => Boolean(x)).slice(0, 16);
  if (!ok.length) return [];
  const got = await ask("cleo", {
    system: `You pick photos from ${brand}'s website that Kaviar can use in its ads: product shots, products in use, textures, lifestyle photos of the brand's products. Leave out placeholders and avatars, logos, solid or near-empty images, banners that are mostly text, offices, buildings, staff and event photos, and repeats.`,
    content: [...ok.flatMap((o, i): Block[] => [{ type: "text", text: `Photo ${i}` }, { type: "image", source: { type: "base64", media_type: o.mime as "image/jpeg", data: o.data } }]), { type: "text", text: "Which photos to keep? Give their numbers." }],
    schema: z.object({ keep: z.array(z.number().int()) }),
  });
  return (got?.keep ?? []).filter((i) => ok[i]).map((i) => ok[i].url).slice(0, 12);
}
