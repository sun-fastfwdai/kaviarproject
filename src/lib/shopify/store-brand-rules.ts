/** Which brand a store belongs to when the install began on Shopify's side and named none. No database here, so it can be tested alone. */
export type BrandSite = { id: string; website: string | null; store: string | null; storeStatus: string | null };

export function siteHost(v: string | null | undefined): string {
  if (!v?.trim()) return "";
  try {
    return new URL(/^https?:\/\//i.test(v.trim()) ? v.trim() : `https://${v.trim()}`).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return "";
  }
}

/**
 * The store joins the brand that already has its website. Only when exactly one brand has it, and that brand has no other
 * store connected: anything less certain makes a new brand, as before.
 */
export function pickBrand(brands: BrandSite[], site: string, shop: string): string | null {
  const want = siteHost(site);
  if (!want) return null;
  const same = brands.filter((b) => siteHost(b.website) === want);
  if (same.length !== 1) return null;
  const [b] = same;
  return !b.store || b.store === shop || b.storeStatus !== "connected" ? b.id : null;
}
