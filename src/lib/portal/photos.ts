import "server-only";
import { createHash } from "node:crypto";
import { z } from "zod";
import { ask, type Block } from "../ai/client";
import { fetchPublic, readPage } from "../ai/site";
import { imageSize } from "../assets/image";
import { saveAsset } from "../assets/storage";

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

export type FoundLogo = { url: string; mime: string; data: Buffer; width?: number; height?: number };

/**
 * The brand's logo from its website: the header image named "logo" (SVG first), the site's schema.org logo, then its large app icon.
 * Small favicons and images that don't download don't count.
 */
export async function findLogo(site: string, brand: string): Promise<FoundLogo | null> {
  const page = await readPage(site).catch(() => null);
  if (!page) return null;
  const html = page.html, abs = (u: string) => { try { return new URL(u.replace(/&amp;/g, "&"), page.url).toString(); } catch { return null; } };
  const tags = [...html.matchAll(/<img\b[^>]*>/gi)].map((m) => m[0]);
  const src = (t: string) => t.match(/\s(?:data-src|src)=["']([^"']+)["']/i)?.[1] ?? null;
  const named = tags.filter((t) => /logo/i.test(t) && !/partner|client|footer|sns|kakao|naver|instagram|facebook|youtube|payment/i.test(t)).map(src);
  const header = html.match(/<header\b[\s\S]*?<\/header>/i)?.[0] ?? html.slice(0, 60_000);
  const inHeader = [...header.matchAll(/<img\b[^>]*>/gi)].map((m) => src(m[0]));
  const ld = [...html.matchAll(/"logo"\s*:\s*(?:\{[^}]*?"url"\s*:\s*)?"([^"]+)"/gi)].map((m) => m[1]);
  const icons = [...html.matchAll(/<link\b[^>]*rel=["'][^"']*(?:apple-touch-icon|icon)[^"']*["'][^>]*>/gi)].map((m) => m[0])
    .filter((t) => /apple-touch-icon/i.test(t) || /sizes=["'](1[89]\d|[2-9]\d\d)/i.test(t)).map((t) => t.match(/href=["']([^"']+)["']/i)?.[1] ?? null);
  // Full size, not the thumbnail: Shopify's _small/_100x suffixes and width placeholders are dropped.
  const big = (u: string) => u.replace(/\{width\}/g, "800").replace(/_(small|compact|medium|thumb|\d+x\d*)(?=\.(png|jpe?g|webp|gif)(\?|$))/i, "").replace(/([?&])width=\d+/i, "$1width=800");
  const list = [...new Set([...named, ...inHeader.slice(0, 3), ...ld, ...icons].filter((u): u is string => Boolean(u) && !u!.startsWith("data:")).map(abs).filter((u): u is string => Boolean(u)).map(big))].slice(0, 8);
  const got = (await Promise.all(list.map(async (url): Promise<FoundLogo | null> => {
    const res = await fetchPublic(url, 8000, "image/*").catch(() => null);
    const mime = res?.headers.get("content-type")?.split(";")[0] ?? "";
    if (!res?.ok || !/^image\/(svg\+xml|png|jpeg|webp)$/.test(mime)) return null;
    const data = Buffer.from(await res.arrayBuffer());
    if (!data.length || data.length > 2 * 1024 * 1024) return null;
    if (mime === "image/svg+xml") return /<script/i.test(data.toString("utf8")) ? null : { url, mime, data };
    const { width, height } = imageSize(data);
    if ((width && width < 64) || (width && height && height > width * 1.3)) return null; // favicons and tall pictures aren't logos
    return { url, mime, data, width, height };
  }))).filter((x): x is FoundLogo => Boolean(x));

  // A logo drawn inline in the header (common on Shopify): the SVG inside the home link or an element named "logo".
  const home = [...header.matchAll(/<a\b[^>]*href=["'](?:\/|https?:\/\/[^"'/]+\/?)["'][^>]*>([\s\S]{0,20000}?)<\/a>/gi)].map((m) => m[1]);
  const logoBox = [...header.matchAll(/<(?:div|span|a|h1)\b[^>]*(?:class|id|aria-label)=["'][^"']*logo[^"']*["'][^>]*>([\s\S]{0,20000}?)<\/(?:div|span|a|h1)>/gi)].map((m) => m[1]);
  const inline = [...logoBox, ...home].map((b) => b.match(/<svg\b[\s\S]*?<\/svg>/i)?.[0]).find((x) => x && x.length > 200 && !/<script/i.test(x) && !/icon-(cart|search|account|menu)/i.test(x));
  const svgInline = inline ? { url: page.url, mime: "image/svg+xml", data: Buffer.from(/xmlns=/.test(inline) ? inline : inline.replace("<svg", '<svg xmlns="http://www.w3.org/2000/svg"')) } : null;

  // An SVG named "logo" is the logo. Otherwise Cleo looks at the pictures and picks the one that is the brand's logo — or none.
  const svgNamed = got.find((g) => g.mime === "image/svg+xml" && /logo/i.test(g.url) && !/white|inverse|negative|light/i.test(g.url));
  if (svgNamed) return svgNamed;
  const raster = got.filter((g) => g.mime !== "image/svg+xml").slice(0, 5);
  if (raster.length) {
    const pick = await ask("cleo", {
      system: `You find ${brand}'s logo among images from its website. A logo is the brand's name set as a wordmark, or its symbol — not a banner, a campaign header (like "Gift guide"), a product photo, a payment or social icon, or another brand's logo. White logos meant for dark backgrounds count but are worse than dark ones.`,
      content: [...raster.flatMap((r, i): Block[] => [{ type: "text", text: `Image ${i}` }, { type: "image", source: { type: "base64", media_type: r.mime as "image/png", data: r.data.toString("base64") } }]), { type: "text", text: `Which image is ${brand}'s logo? -1 if none.` }],
      schema: z.object({ logo: z.number().int() }),
    }).catch(() => null);
    if (pick && raster[pick.logo]) return raster[pick.logo];
  }
  return svgInline ?? got.find((g) => g.mime === "image/svg+xml") ?? null;
}

/** Downloads the picked photos and saves them as the brand's own imagery, marked as from its website. */
export async function savePhotos(brandId: string, urls: string[], by: string | null): Promise<number> {
  let saved = 0;
  await Promise.all(urls.slice(0, 12).map(async (u, i) => {
    const res = await fetchPublic(u, 12_000, "image/*").catch(() => null);
    const mime = res?.headers.get("content-type")?.split(";")[0] ?? "";
    if (!res?.ok || !/^image\/(jpeg|png|webp)$/.test(mime)) return;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > 8 * 1024 * 1024) return;
    const name = (decodeURIComponent(new URL(u).pathname.split("/").pop() ?? "") || `photo-${i + 1}`).slice(0, 120);
    await saveAsset({ brandId, kind: "imagery", name, mime, size: buf.length, data: buf, meta: { ...imageSize(buf), from: "website" }, createdBy: by });
    saved++;
  }));
  return saved;
}

/** Saves the found logo as the brand's logo, marked as from its website, so the brand sees it and can replace it. */
export async function saveLogo(brandId: string, logo: FoundLogo, by: string | null) {
  const ext = logo.mime === "image/svg+xml" ? "svg" : logo.mime.split("/")[1].replace("jpeg", "jpg");
  await saveAsset({ brandId, kind: "logo", name: `logo.${ext}`, mime: logo.mime, size: logo.data.length, data: logo.data, meta: { width: logo.width, height: logo.height, from: "website" }, createdBy: by });
}
