import { afterEach, describe, expect, it } from "vitest";
import { createHmac } from "node:crypto";
import { pickBrand, siteHost } from "@/lib/shopify/store-brand-rules";
import { scopesAllowed, shopifyAppFor, shopifyReadyFor, shopifyStartFor, verifyShopifyQueryHmac, verifyShopifyWebhook } from "@/lib/shopify/apps";

const KEYS = ["SHOPIFY_API_KEY", "SHOPIFY_API_SECRET", "SHOPIFY_SCOPES", "SHOPIFY_THERAUME_API_KEY", "SHOPIFY_THERAUME_API_SECRET", "SHOPIFY_THERAUME_SCOPES", "SHOPIFY_KAVIAR_API_KEY", "SHOPIFY_KAVIAR_API_SECRET", "SHOPIFY_KAVIAR_LISTING_URL"] as const;
const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));

function setApps() {
  process.env.SHOPIFY_API_KEY = "default-key";
  process.env.SHOPIFY_API_SECRET = "default-secret";
  process.env.SHOPIFY_SCOPES = "read_orders,read_products,read_inventory,read_customers,read_themes,write_themes";
  process.env.SHOPIFY_THERAUME_API_KEY = "theraume-key";
  process.env.SHOPIFY_THERAUME_API_SECRET = "theraume-secret";
  process.env.SHOPIFY_THERAUME_SCOPES = "read_orders,read_products,read_inventory,read_customers";
}

afterEach(() => {
  for (const k of KEYS) {
    if (saved[k] == null) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

describe("shopify apps", () => {
  it("uses the Theraume app for Raume and the default app for other stores", () => {
    setApps();
    expect(shopifyAppFor({ slug: "raume" }).apiKey).toBe("theraume-key");
    expect(shopifyAppFor({ shop: "mq3fup-zp.myshopify.com" }).id).toBe("theraume");
    expect(shopifyAppFor({ shop: "the-raume.myshopify.com" }).scopes).toEqual(["read_orders", "read_products", "read_inventory", "read_customers"]);
    expect(shopifyAppFor({ slug: "ps", shop: "v1161i-gc.myshopify.com" }).apiKey).toBe("default-key");
  });

  it("does not fall Raume back to the Percent Science app", () => {
    setApps();
    delete process.env.SHOPIFY_THERAUME_API_KEY;
    delete process.env.SHOPIFY_THERAUME_API_SECRET;
    expect(shopifyReadyFor({ slug: "raume" })).toBe(false);
    expect(shopifyReadyFor({ slug: "ps" })).toBe(true);
  });

  it("drops extra scopes the Theraume app does not have", () => {
    setApps();
    const app = shopifyAppFor({ slug: "raume" });
    expect(scopesAllowed(app, ["write_products", "read_orders", "write_themes"])).toEqual(["read_orders"]);
  });

  it("accepts OAuth and webhook signatures from either app", () => {
    setApps();
    const q = new URLSearchParams("code=abc&shop=mq3fup-zp.myshopify.com&state=s&timestamp=1");
    const entries = [...q.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    q.set("hmac", createHmac("sha256", "theraume-secret").update(new URLSearchParams(entries).toString()).digest("hex"));
    expect(verifyShopifyQueryHmac(q, { shop: "mq3fup-zp.myshopify.com" })).toBe(true);
    expect(verifyShopifyQueryHmac(q, { shop: "v1161i-gc.myshopify.com" })).toBe(false);
    const body = "{\"id\":1}";
    const hmac = createHmac("sha256", "default-secret").update(body, "utf8").digest("base64");
    expect(verifyShopifyWebhook(body, hmac, "v1161i-gc.myshopify.com")).toBe(true);
    expect(verifyShopifyWebhook(body, hmac, "mq3fup-zp.myshopify.com")).toBe(false);
    expect(verifyShopifyWebhook(body, "nope", "v1161i-gc.myshopify.com")).toBe(false);
  });
});

describe("a store installed from Shopify's side", () => {
  const raume = { id: "raume", website: "https://theraume.com", store: null, storeStatus: null };
  const other = { id: "other", website: "https://www.other.com/shop", store: "other.myshopify.com", storeStatus: "connected" };

  it("joins the brand that already has its website", () => {
    expect(siteHost("https://www.TheRaume.com/pages/about")).toBe("theraume.com");
    expect(pickBrand([raume, other], "www.theraume.com", "mq3fup-zp.myshopify.com")).toBe("raume");
    expect(pickBrand([raume, other], "other.com", "other.myshopify.com")).toBe("other"); // the same store, connecting again
  });

  it("makes a new brand when the match is not certain", () => {
    expect(pickBrand([raume, other], "nobody.com", "x.myshopify.com")).toBeNull();
    expect(pickBrand([raume, { ...raume, id: "copy" }], "theraume.com", "mq3fup-zp.myshopify.com")).toBeNull(); // two brands share the site
    expect(pickBrand([other], "other.com", "second.myshopify.com")).toBeNull(); // that brand already has another store
    expect(pickBrand([{ ...raume, website: null }], "", "x.myshopify.com")).toBeNull();
  });
});

describe("the public Kaviar app", () => {
  const withKaviar = () => { setApps(); process.env.SHOPIFY_KAVIAR_API_KEY = "kaviar-key"; process.env.SHOPIFY_KAVIAR_API_SECRET = "kaviar-secret"; };

  it("changes nothing until its keys are set", () => {
    setApps();
    delete process.env.SHOPIFY_KAVIAR_API_KEY;
    delete process.env.SHOPIFY_KAVIAR_API_SECRET;
    expect(shopifyAppFor({ shop: "new-store.myshopify.com" }).apiKey).toBe("default-key");
  });

  it("takes every new store, and leaves Percent Science and Raume on their own apps", () => {
    withKaviar();
    expect(shopifyAppFor({ shop: "new-store.myshopify.com" }).id).toBe("kaviar");
    expect(shopifyAppFor({ slug: "some-brand" }).apiKey).toBe("kaviar-key");
    expect(shopifyAppFor({ slug: "ps", shop: "v1161i-gc.myshopify.com" }).apiKey).toBe("default-key");
    expect(shopifyAppFor({ shop: "v1161i-gc.myshopify.com" }).id).toBe("default"); // a webhook or an install from that store
    expect(shopifyAppFor({ slug: "raume" }).id).toBe("theraume");
  });

  it("keeps a store on the app it connected with", () => {
    withKaviar();
    expect(shopifyAppFor({ shop: "old.myshopify.com", apiKey: "default-key", appId: "default" }).id).toBe("default");
    expect(shopifyAppFor({ shop: "old.myshopify.com", apiKey: "default-key" }).id).toBe("default");
    expect(shopifyAppFor({ shop: "v1161i-gc.myshopify.com", apiKey: "kaviar-key", appId: "kaviar" }).id).toBe("kaviar");
  });

  it("checks a webhook with the secret of the store's app", () => {
    withKaviar();
    const body = JSON.stringify({ shop_domain: "new-store.myshopify.com" });
    const signed = (secret: string) => createHmac("sha256", secret).update(body).digest("base64");
    expect(verifyShopifyWebhook(body, signed("kaviar-secret"), "new-store.myshopify.com")).toBe(true);
    expect(verifyShopifyWebhook(body, signed("default-secret"), "new-store.myshopify.com")).toBe(false);
    expect(verifyShopifyWebhook(body, signed("default-secret"), "v1161i-gc.myshopify.com")).toBe(true);
  });

  it("never asks a brand on it to type a store address: the install starts on Shopify", () => {
    withKaviar();
    delete process.env.SHOPIFY_KAVIAR_LISTING_URL;
    expect(shopifyStartFor("some-brand")).toEqual({ typed: false, listing: null }); // in review: nothing to open yet
    process.env.SHOPIFY_KAVIAR_LISTING_URL = "https://apps.shopify.com/kaviar";
    expect(shopifyStartFor("some-brand")).toEqual({ typed: false, listing: "https://apps.shopify.com/kaviar" });
    process.env.SHOPIFY_KAVIAR_LISTING_URL = "https://elsewhere.example/kaviar";
    expect(shopifyStartFor("some-brand").listing).toBeNull(); // only Shopify's own App Store counts
    // The stores on their own private apps are not App Store installs and keep giving their address.
    expect(shopifyStartFor("raume").typed).toBe(true);
    expect(shopifyStartFor("ps").typed).toBe(true);
  });
});
