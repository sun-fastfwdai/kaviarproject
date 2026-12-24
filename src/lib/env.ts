import "server-only";

function read(name: string): string | undefined {
  const v = process.env[name];
  return v && v.trim() ? v.trim() : undefined;
}

function need(name: string): string {
  const v = read(name);
  if (!v) throw new Error(`Missing environment variable ${name}. See .env.example.`);
  return v;
}

export const env = {
  appUrl: () => (read("APP_URL") ?? "http://localhost:3000").replace(/\/$/, ""),
  /** Links inside outreach mail. Preview and local hosts stay off vercel.app, which Gmail treats as spam. */
  mailLinkBase: () => {
    const app = (read("APP_URL") ?? "http://localhost:3000").replace(/\/$/, "");
    try {
      const host = new URL(app).hostname;
      if (host === "localhost" || host === "127.0.0.1" || host === "0.0.0.0" || host === "::1" || host.endsWith(".vercel.app")) return "https://kaviarproject.com";
    } catch { /* keep the configured app URL */ }
    return app;
  },
  sessionSecret: () => need("SESSION_SECRET"),
  tokenKey: () => need("TOKEN_ENCRYPTION_KEY"),
  cronSecret: () => read("CRON_SECRET"),
  // Google sign-in for Search Console (an OAuth client in Google Cloud with the Search Console API on).
  google: () => ({ clientId: need("GOOGLE_CLIENT_ID"), clientSecret: need("GOOGLE_CLIENT_SECRET") }),
  googleConfigured: () => Boolean(read("GOOGLE_CLIENT_ID") && read("GOOGLE_CLIENT_SECRET")),
  /** Emails that are always owners. Each signs in with Google on the team's page and gets an owner account if it has none: how the first owner exists, and the way back in if every owner is lost. */
  ownerEmails: () => (read("OWNER_EMAILS") ?? "").split(/[\s,;]+/).map((e) => e.toLowerCase()).filter((e) => e.includes("@")),
  /** Pub/Sub topic Gmail users.watch pushes to. Unset means watch is not registered. */
  gmailPubSubTopic: () => read("GMAIL_PUBSUB_TOPIC") ?? null,
  gmailPushSecret: () => read("GMAIL_PUSH_SECRET"),
  /** The postal address under a first email to someone new. US law asks for one in commercial mail. */
  postalAddress: () => read("OUTREACH_POSTAL_ADDRESS") ?? null,
  /** Signs the email service's delivery news (delivered, opened, clicked, bounced). */
  resendWebhookSecret: () => read("RESEND_WEBHOOK_SECRET") ?? null,
  shopify: () => ({
    apiKey: need("SHOPIFY_API_KEY"),
    apiSecret: need("SHOPIFY_API_SECRET"),
    apiVersion: read("SHOPIFY_API_VERSION") ?? "2026-10",
    scopes: (read("SHOPIFY_SCOPES") ?? "read_orders,read_all_orders,read_products,read_inventory,read_customers")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
    backfillDays: Number(read("SHOPIFY_BACKFILL_DAYS") ?? 365),
  }),
  /** The public Kaviar app (Shopify App Store). Every store that is not on its own app uses it, once these keys are set. */
  shopifyKaviar: () => {
    const apiKey = read("SHOPIFY_KAVIAR_API_KEY");
    const apiSecret = read("SHOPIFY_KAVIAR_API_SECRET");
    if (!apiKey || !apiSecret) return null;
    return {
      apiKey,
      apiSecret,
      apiVersion: read("SHOPIFY_API_VERSION") ?? "2026-10",
      scopes: (read("SHOPIFY_KAVIAR_SCOPES") ?? "read_orders,read_products,read_inventory,read_customers")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
      backfillDays: Number(read("SHOPIFY_BACKFILL_DAYS") ?? 365),
    };
  },
  /** Second Shopify app for The Raume. Raume connect stays off until these keys are set. */
  shopifyTheraume: () => {
    const apiKey = read("SHOPIFY_THERAUME_API_KEY");
    const apiSecret = read("SHOPIFY_THERAUME_API_SECRET");
    if (!apiKey || !apiSecret) return null;
    return {
      apiKey,
      apiSecret,
      apiVersion: read("SHOPIFY_API_VERSION") ?? "2026-10",
      scopes: (read("SHOPIFY_THERAUME_SCOPES") ?? "read_orders,read_products,read_inventory,read_customers")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
      backfillDays: Number(read("SHOPIFY_BACKFILL_DAYS") ?? 365),
    };
  },
  meta: () => ({
    appId: need("META_APP_ID"),
    appSecret: need("META_APP_SECRET"),
    apiVersion: read("META_API_VERSION") ?? "v26.0",
    scopes: (read("META_SCOPES") ?? "ads_read,business_management").split(",").map((s) => s.trim()),
    // Facebook Login for Business: a saved login configuration (permissions picked in the Meta app).
    configId: read("META_CONFIG_ID"),
    backfillDays: Number(read("META_BACKFILL_DAYS") ?? 90),
  }),
  shopifyConfigured: () => Boolean((read("SHOPIFY_API_KEY") && read("SHOPIFY_API_SECRET")) || (read("SHOPIFY_THERAUME_API_KEY") && read("SHOPIFY_THERAUME_API_SECRET")) || (read("SHOPIFY_KAVIAR_API_KEY") && read("SHOPIFY_KAVIAR_API_SECRET"))),
  tiktokShop: () => ({
    appKey: need("TIKTOK_SHOP_APP_KEY"),
    appSecret: need("TIKTOK_SHOP_APP_SECRET"),
    serviceId: need("TIKTOK_SHOP_SERVICE_ID"),
    redirectUri: read("TIKTOK_SHOP_OAUTH_REDIRECT_URI") ?? `${(read("APP_URL") ?? "http://localhost:3000").replace(/\/$/, "")}/api/integrations/commerce/tiktok-shop/callback`,
  }),
  tiktokShopConfigured: () => Boolean(read("TIKTOK_SHOP_APP_KEY") && read("TIKTOK_SHOP_APP_SECRET") && read("TIKTOK_SHOP_SERVICE_ID")),
  /** Login with Amazon for the Selling Partner app. The redirect URI is the Allowed Return URL registered on that app. */
  amazon: () => ({
    clientId: need("AMAZON_LWA_CLIENT_ID"),
    clientSecret: need("AMAZON_LWA_CLIENT_SECRET"),
    appId: need("AMAZON_SP_API_APP_ID"),
    redirectUri: read("AMAZON_OAUTH_REDIRECT_URI") ?? `${(read("APP_URL") ?? "http://localhost:3000").replace(/\/$/, "")}/api/amazon/callback`,
    draft: read("AMAZON_SP_API_PUBLISHED") !== "1",
  }),
  amazonConfigured: () => Boolean(read("AMAZON_LWA_CLIENT_ID") && read("AMAZON_LWA_CLIENT_SECRET") && read("AMAZON_SP_API_APP_ID")),
  /** Login with Amazon for the Ads API. The return URL is the one registered on that security profile. */
  amazonAds: () => ({
    clientId: need("AMAZON_ADS_CLIENT_ID"),
    clientSecret: need("AMAZON_ADS_CLIENT_SECRET"),
    redirectUri: read("AMAZON_ADS_REDIRECT_URI") ?? (process.env.VERCEL_ENV === "production" ? "https://kaviarproject.com/api/amazon/ads/callback" : `${(read("APP_URL") ?? "http://localhost:3000").replace(/\/$/, "")}/api/amazon/ads/callback`),
  }),
  amazonAdsConfigured: () => Boolean(read("AMAZON_ADS_CLIENT_ID") && read("AMAZON_ADS_CLIENT_SECRET")),
  aiConfigured: () => Boolean(read("ANTHROPIC_API_KEY")),
  /** Hermes process. Unset means a tick is recorded as skipped and the TypeScript draft loop is not used instead. */
  ascentServiceUrl: () => (read("ASCENT_SERVICE_URL") ?? "").replace(/\/$/, ""),
  /** TikTok crawl control. Local default is applied in graph/control.ts when this is unset. */
  graphControlUrl: () => (read("GRAPH_CONTROL_URL") ?? "").replace(/\/$/, ""),
  /** Same secret graph-control uses as GRAPH_CONTROL_TOKEN. Empty locally, where the crawl page has no password. */
  graphControlToken: () => read("GRAPH_CONTROL_TOKEN") ?? "",
  /** Page enrich control. Local default is applied in enrich/control.ts when this is unset. */
  enrichControlUrl: () => (read("ENRICH_CONTROL_URL") ?? "").replace(/\/$/, ""),
  /** Same secret the enrich worker uses as ENRICH_CONTROL_TOKEN. Empty locally. */
  enrichControlToken: () => read("ENRICH_CONTROL_TOKEN") ?? "",
  /** Retailer crawl control. Local default is applied in retail/control.ts when this is unset. */
  retailControlUrl: () => (read("RETAIL_CONTROL_URL") ?? "").replace(/\/$/, ""),
  /** Same secret retail crawl control uses as RETAIL_CONTROL_TOKEN. Empty locally. */
  retailControlToken: () => read("RETAIL_CONTROL_TOKEN") ?? "",
  /** Shared with packages/agent-service. The internal routes refuse a call that does not carry it. */
  kayInternalToken: () => read("KAY_INTERNAL_TOKEN") ?? "",
  // Higgsfield Cloud API key: "<key id>:<key secret>" (or the two halves in HIGGSFIELD_API_KEY_ID / _SECRET).
  higgsfield: () => read("HIGGSFIELD_API") ?? (read("HIGGSFIELD_API_KEY_ID") && read("HIGGSFIELD_API_KEY_SECRET") ? `${read("HIGGSFIELD_API_KEY_ID")}:${read("HIGGSFIELD_API_KEY_SECRET")}` : null),
  metaConfigured: () => Boolean(read("META_APP_ID") && read("META_APP_SECRET")),
  /** TikHub reads a live TikTok or Instagram post: the video file and its current counts. */
  tikhubKey: () => read("TIKHUB_API_KEY") ?? null,
};
