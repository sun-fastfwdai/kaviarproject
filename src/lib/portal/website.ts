import "server-only";
import { z } from "zod";
import { ask } from "../ai/client";
import { readPage, shopifyProducts, toUrl, type Page } from "../ai/site";
import type { Item } from "./linesheet";

/** The products a brand's website sells: from a Shopify storefront's own catalog, or read off the pages by Cleo. */
export async function readWebsite(input: string): Promise<{ items: Item[]; origin: string | null; error?: string }> {
  const u = toUrl(input);
  if (!u) return { items: [], origin: null, error: "Add a website, like brand.com" };
  const item = (name: string, retail: number | null): Item => ({ sku: null, name: name.slice(0, 200), variant: null, barcode: null, cost: null, wholesale: null, retail, stock: null });

  const shop = await shopifyProducts(u.origin);
  if (shop?.length) return { items: shop.map((p) => item(p.title, p.prices.length ? Math.min(...p.prices) : null)), origin: u.origin };

  const home = await readPage(u.toString());
  if (!home) return { items: [], origin: u.origin, error: `Couldn’t open ${u.hostname}` };
  const pages: Page[] = [home];
  const links = [...new Set(home.links.filter((l) => {
    try { const x = new URL(l.href); return x.hostname === home.host && x.pathname !== "/" && !/\/(cart|account|login|search|checkout|cdn|blog|news)/i.test(x.pathname); } catch { return false; }
  }).sort((a, b) => Number(b.inNav) - Number(a.inNav)).map((l) => l.href.split("#")[0]))].slice(0, 11);
  for (let i = 0; i < links.length; i += 4) (await Promise.all(links.slice(i, i + 4).map((l) => readPage(l)))).forEach((p) => p && pages.push(p));
  const got = await ask("cleo", {
    system: "You are Cleo, Kaviar's catalog agent. List the products this website sells, with the price when the page shows it. Only products clearly for sale. Never invent a price.",
    content: pages.map((p) => `${p.url}\n${p.title ?? ""}\n${p.text.slice(0, 1500)}`).join("\n\n"),
    schema: z.object({ products: z.array(z.object({ name: z.string(), price: z.number().nullable() })) }),
  });
  const items = (got?.products ?? []).filter((p) => p.name.trim()).map((p) => item(p.name.trim(), p.price));
  return { items, origin: u.origin, ...(items.length ? {} : { error: "No products found on the site" }) };
}
