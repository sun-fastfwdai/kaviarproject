import { sql } from "drizzle-orm";
import type { Onboarding } from "../onboarding/types";
import type { AdCheck } from "../creative/rubric";
import type { AdsRead, Evidence, ManualAd, MarketReport, Positioning, RivalAds, Step, TestPlan } from "../research/types";
import type { Agreement, BriefBody, BriefTerms, CampaignAgreement, Handle, RefAd, SendEvent, SendStatus, Shipping, UploadNote, UploadStatus } from "../creators/types";
import type { Calibration, PanelBody, PanelKind, Persona, Reaction, TestItem, TestResult, TestSource } from "../audience/types";
import {
  bigint,
  customType,
  boolean,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

const tz = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });
const money = (name: string) => numeric(name, { precision: 14, scale: 2, mode: "number" });
const gid = (name: string) => bigint(name, { mode: "number" });

// ---------------------------------------------------------------- Kaviar team (operators only; brands never log in)
export const members = pgTable("members", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  role: text("role").notNull().default("operator"), // owner | operator | brand (sees only its own brands)
  passwordHash: text("password_hash"), // empty when the account only signs in with Google
  googleSub: text("google_sub").unique(),
  approvedAt: tz("approved_at"), // null until Kaviar approves a self-serve signup; invites and existing accounts are set
  createdAt: tz("created_at").notNull().defaultNow(),
});

export const sessions = pgTable("sessions", {
  id: text("id").primaryKey(), // sha256(token); the raw token only lives in the cookie
  memberId: uuid("member_id").notNull().references(() => members.id, { onDelete: "cascade" }),
  expiresAt: tz("expires_at").notNull(),
  createdAt: tz("created_at").notNull().defaultNow(),
});

/** Server-side OAuth round-trip. The cookie alone fails when Connect starts on one host and the provider returns to another. */
export const oauthStates = pgTable("oauth_states", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
  expiresAt: tz("expires_at").notNull(),
  createdAt: tz("created_at").notNull().defaultNow(),
});

// ---------------------------------------------------------------- Brands + their connected sources
export const brands = pgTable("brands", {
  id: uuid("id").primaryKey().defaultRandom(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  category: text("category"),
  website: text("website"),
  currency: text("currency").notNull().default("USD"),
  timezone: text("timezone").notNull().default("UTC"),
  // Cold first touches this brand may send per local day, shared across every mailbox assigned to it.
  dailySendLimit: integer("daily_send_limit").notNull().default(30),
  // Minutes between first-touch bursts. Replies are not paced by this.
  sendEveryMinutes: integer("send_every_minutes").notNull().default(10),
  // How many first touches may leave in one burst. 1 is one email every N minutes.
  sendsPerBurst: integer("sends_per_burst").notNull().default(1),
  imageUrl: text("image_url"),
  isSample: boolean("is_sample").notNull().default(false),
  deletedAt: tz("deleted_at"), // removed by an owner; data is purged in the background
  // New-brand onboarding: furthest step reached (1–5) while the brand is a draft; null once it's live.
  onboardingStep: integer("onboarding_step"),
  onboarding: jsonb("onboarding").$type<Onboarding>().notNull().default({}),
  // Store apps (Recharge, Judge.me, Klaviyo…): requested of the merchant / connected, set by the team.
  integrations: jsonb("integrations").$type<Record<string, { status: "requested" | "connected"; at: string; by?: string }>>().notNull().default({}),
  // What the Kaviar team has switched on for this brand (set from the Brands list, not by the brand). Store builder is off unless switched on.
  features: jsonb("features").$type<BrandFeatures>().notNull().default({}),
  // What the brand itself set in the brand portal (goals); read by the team too.
  portal: jsonb("portal").$type<BrandPortal>().notNull().default({}),
  createdBy: uuid("created_by").references(() => members.id, { onDelete: "set null" }),
  createdAt: tz("created_at").notNull().defaultNow(),
});

export type BrandFeatures = { storeBuilder?: boolean };
export type BrandGoals = { revenue: number | null; budget: number | null; date: string | null; dateLabel: string | null; at: string; by: string | null };
export type BrandPortal = {
  goals?: BrandGoals; socials?: import("../portal/socials").Social[];
  site?: { shopify: boolean }; // the brand's website runs on Shopify
  signup?: { at: string; by: string; invited: boolean }; // the brand created itself in the brand portal
  scan?: import("../portal/scan").Scan; // what Cleo found on the website when the brand joined
  onboarded?: { at: string; by: string }; // finished or skipped the setup steps
  dropship?: Dropship;
};

/** Extra columns from the universal retail linesheet. The row's name, SKU, prices and main image stay in their own columns. */
export type ProductSheet = {
  brand?: string | null; department?: string | null; subcategory?: string | null; size?: string | null; scent?: string | null;
  keyIngredients?: string | null; ingredients?: string | null; howTo?: string | null; origin?: string | null;
  dimensions?: string | null; shipSpeed?: string | null; images?: string | null;
  casePack?: string | null; moq?: string | null; leadTime?: string | null;
};
export type DropshipStage = "approved" | "in-review" | "live";
export type DropshipEvent = { at: string; by: string; kind: "started" | "profile" | "linesheet" | "submitted" | "approved" | "progress"; note?: string };
export type DropshipProfile = {
  legalName: string; headquarters: string; contactName: string; contactEmail: string; contactPhone: string;
  categories: string[]; description: string;
};
/** Online-retailer onboarding. The team reads this on the brand's own page and approves it there. */
export type Dropship = {
  program: "online-retailer";
  status: "draft" | "submitted" | "approved";
  stage?: DropshipStage; // set by the team after approval
  profile?: DropshipProfile;
  /** Team setup that has to be finished before the submission can be approved. */
  checks?: { email?: { done?: boolean; address?: string }; pbpAccount?: boolean; pbpRegistered?: boolean; pbpStatus?: string };
  submittedAt?: string;
  approvedAt?: string;
  approvedBy?: string;
  /** Set when the brand starts the application from the desk. Lets them leave and continue later. */
  applyStartedAt?: string;
  events: DropshipEvent[];
};
export type Provider = "shopify" | "meta" | "google" | "tiktok" | "amazon" | "amazon_ads"; // google: Search Console, read-only. tiktok: TikTok Shop. amazon: Selling Partner. amazon_ads: Amazon Ads.
export type ConnectionStatus = "connected" | "choose_account" | "needs_reauth" | "disconnected" | "sample";

export const connections = pgTable(
  "connections",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    brandId: uuid("brand_id").notNull().references(() => brands.id, { onDelete: "cascade" }),
    provider: text("provider").$type<Provider>().notNull(),
    status: text("status").$type<ConnectionStatus>().notNull(),
    externalId: text("external_id"), // shop domain (x.myshopify.com) or Meta ad account (act_123)
    displayName: text("display_name"),
    scopes: text("scopes").array().notNull().default(sql`'{}'::text[]`),
    accessToken: text("access_token"), // AES-256-GCM encrypted
    refreshToken: text("refresh_token"), // AES-256-GCM encrypted (Shopify expiring offline tokens)
    accessExpiresAt: tz("access_expires_at"),
    refreshExpiresAt: tz("refresh_expires_at"),
    details: jsonb("details").$type<Record<string, unknown>>().notNull().default({}),
    lastError: text("last_error"),
    connectedBy: uuid("connected_by").references(() => members.id, { onDelete: "set null" }),
    connectedAt: tz("connected_at"),
    updatedAt: tz("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("connections_brand_provider").on(t.brandId, t.provider), index("connections_external").on(t.provider, t.externalId)],
);

// ---------------------------------------------------------------- Sync bookkeeping
export type SyncTrigger = "connect" | "manual" | "schedule" | "webhook";

export const syncRuns = pgTable(
  "sync_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    brandId: uuid("brand_id").notNull().references(() => brands.id, { onDelete: "cascade" }),
    provider: text("provider").$type<Provider>().notNull(),
    trigger: text("trigger").$type<SyncTrigger>().notNull(),
    mode: text("mode").$type<"backfill" | "incremental">().notNull(),
    status: text("status").$type<"running" | "success" | "error">().notNull().default("running"),
    rows: integer("rows").notNull().default(0),
    detail: jsonb("detail").$type<Record<string, number>>().notNull().default({}),
    message: text("message"),
    error: text("error"),
    startedAt: tz("started_at").notNull().defaultNow(),
    finishedAt: tz("finished_at"),
  },
  (t) => [
    index("sync_runs_brand_started").on(t.brandId, t.startedAt),
    // At most one running sync per brand + source: the insert itself is the lock.
    uniqueIndex("sync_runs_one_running").on(t.brandId, t.provider).where(sql`status = 'running'`),
  ],
);

export const syncCursors = pgTable(
  "sync_cursors",
  {
    brandId: uuid("brand_id").notNull().references(() => brands.id, { onDelete: "cascade" }),
    provider: text("provider").$type<Provider>().notNull(),
    resource: text("resource").notNull(),
    cursor: text("cursor"),
    lastSuccessAt: tz("last_success_at"),
  },
  (t) => [primaryKey({ columns: [t.brandId, t.provider, t.resource] })],
);

export const webhookEvents = pgTable(
  "webhook_events",
  {
    id: text("id").primaryKey(), // X-Shopify-Event-Id (falls back to webhook id) — makes delivery idempotent
    brandId: uuid("brand_id").references(() => brands.id, { onDelete: "cascade" }),
    shop: text("shop").notNull(),
    topic: text("topic").notNull(),
    receivedAt: tz("received_at").notNull().defaultNow(),
  },
  (t) => [index("webhook_events_brand").on(t.brandId, t.receivedAt)],
);

// ---------------------------------------------------------------- Shopify mirror (read-only copy; no names, emails or addresses)
export const shopProducts = pgTable(
  "shop_products",
  {
    brandId: uuid("brand_id").notNull().references(() => brands.id, { onDelete: "cascade" }),
    id: gid("id").notNull(),
    title: text("title").notNull(),
    handle: text("handle"),
    status: text("status"),
    productType: text("product_type"),
    vendor: text("vendor"),
    imageUrl: text("image_url"),
    totalInventory: integer("total_inventory"),
    priceMin: money("price_min"),
    createdAt: tz("created_at"),
    updatedAt: tz("updated_at"),
  },
  (t) => [primaryKey({ columns: [t.brandId, t.id] })],
);

export const shopVariants = pgTable(
  "shop_variants",
  {
    brandId: uuid("brand_id").notNull().references(() => brands.id, { onDelete: "cascade" }),
    id: gid("id").notNull(),
    productId: gid("product_id").notNull(),
    title: text("title"),
    sku: text("sku"),
    price: money("price"),
    unitCost: money("unit_cost"),
    inventoryQuantity: integer("inventory_quantity"),
  },
  (t) => [primaryKey({ columns: [t.brandId, t.id] }), index("shop_variants_product").on(t.brandId, t.productId)],
);

export const shopCustomers = pgTable(
  "shop_customers",
  {
    brandId: uuid("brand_id").notNull().references(() => brands.id, { onDelete: "cascade" }),
    id: gid("id").notNull(),
    numberOfOrders: integer("number_of_orders").notNull().default(0),
    amountSpent: money("amount_spent"),
    marketingConsent: boolean("marketing_consent"),
    createdAt: tz("created_at"),
    updatedAt: tz("updated_at"),
  },
  (t) => [primaryKey({ columns: [t.brandId, t.id] })],
);

export type Channel = "meta" | "google" | "email" | "direct" | "other";

export const shopOrders = pgTable(
  "shop_orders",
  {
    brandId: uuid("brand_id").notNull().references(() => brands.id, { onDelete: "cascade" }),
    id: gid("id").notNull(),
    name: text("name").notNull(),
    createdAt: tz("created_at").notNull(),
    processedAt: tz("processed_at"),
    updatedAt: tz("updated_at"),
    cancelledAt: tz("cancelled_at"),
    test: boolean("test").notNull().default(false),
    currency: text("currency"),
    total: money("total").notNull(),
    subtotal: money("subtotal"),
    discounts: money("discounts"),
    refunded: money("refunded").notNull().default(0),
    // What the order cost the brand, for profit per order. Tax and shipping charged come with the order; fees are Shopify Payments'
    // own per transaction (null: not Shopify Payments, or not read yet). Cost of goods and shipping labels come from Shopify's
    // reports when the brand allows them (null until then; product cost then falls back to the variants' current cost).
    tax: money("tax"),
    shippingCharged: money("shipping_charged"),
    fees: money("fees"),
    cogs: money("cogs"),
    shippingCost: money("shipping_cost"),
    financialStatus: text("financial_status"),
    fulfillmentStatus: text("fulfillment_status"),
    customerId: gid("customer_id"),
    sourceName: text("source_name"),
    discountCodes: text("discount_codes").array().notNull().default(sql`'{}'::text[]`),
    landingPage: text("landing_page"),
    referrer: text("referrer"),
    utmSource: text("utm_source"),
    utmMedium: text("utm_medium"),
    utmCampaign: text("utm_campaign"),
    utmContent: text("utm_content"),
    utmTerm: text("utm_term"),
    channel: text("channel").$type<Channel>().notNull().default("direct"),
    metaCampaignId: text("meta_campaign_id"), // set when utm_campaign carries {{campaign.id}}
    metaAdId: text("meta_ad_id"), // set when utm_content carries {{ad.id}}
  },
  (t) => [
    primaryKey({ columns: [t.brandId, t.id] }),
    index("shop_orders_brand_created").on(t.brandId, t.createdAt),
    index("shop_orders_brand_customer").on(t.brandId, t.customerId),
  ],
);

export const shopOrderLines = pgTable(
  "shop_order_lines",
  {
    brandId: uuid("brand_id").notNull().references(() => brands.id, { onDelete: "cascade" }),
    id: gid("id").notNull(),
    orderId: gid("order_id").notNull(),
    productId: gid("product_id"),
    variantId: gid("variant_id"),
    title: text("title").notNull(),
    variantTitle: text("variant_title"),
    sku: text("sku"),
    quantity: integer("quantity").notNull(),
    unitPrice: money("unit_price"),
    total: money("total"),
  },
  (t) => [primaryKey({ columns: [t.brandId, t.id] }), index("shop_order_lines_order").on(t.brandId, t.orderId)],
);

// ---------------------------------------------------------------- Meta Ads mirror
export const metaCampaigns = pgTable(
  "meta_campaigns",
  {
    brandId: uuid("brand_id").notNull().references(() => brands.id, { onDelete: "cascade" }),
    id: text("id").notNull(),
    accountId: text("account_id").notNull(),
    name: text("name").notNull(),
    objective: text("objective"),
    status: text("status"),
    effectiveStatus: text("effective_status"),
    dailyBudget: money("daily_budget"),
    lifetimeBudget: money("lifetime_budget"),
    createdTime: tz("created_time"),
    updatedTime: tz("updated_time"),
  },
  (t) => [primaryKey({ columns: [t.brandId, t.id] })],
);

/** An ad as it ran on Meta: its words, its picture or video, and where it sends people. Read with the ad on every sync. */
export type AdCreative = { kind: "image" | "video" | "carousel" | "other"; body: string; title: string; description: string; cta: string | null; image: string | null; videoId: string | null; link: string | null; cards?: number };
/** One slice of an ad's results: an age and gender, or a placement. */
export type AdSeg = { key: string; impressions: number; spend: number; clicks: number; purchases: number; value: number };
/**
 * What the daily rows cannot hold, for the last 30 days, read once a day: how many different people saw the ad and how often
 * (reach cannot be added up across days), how much of a video was watched, and the results split by who saw it and where it ran.
 */
export type AdDetail = {
  at: string; since: string; until: string; reach: number; frequency: number;
  video: { plays: number; p25: number; p50: number; p75: number; p100: number; thruplays: number; avgSeconds: number } | null;
  ages: AdSeg[]; places: AdSeg[];
};
export const metaAds = pgTable(
  "meta_ads",
  {
    brandId: uuid("brand_id").notNull().references(() => brands.id, { onDelete: "cascade" }),
    id: text("id").notNull(),
    campaignId: text("campaign_id"),
    adsetId: text("adset_id"),
    name: text("name").notNull(),
    status: text("status"),
    effectiveStatus: text("effective_status"),
    thumbnailUrl: text("thumbnail_url"),
    createdTime: tz("created_time"),
    updatedTime: tz("updated_time"),
    creative: jsonb("creative").$type<AdCreative>(),
    detail: jsonb("detail").$type<AdDetail>(),
  },
  (t) => [primaryKey({ columns: [t.brandId, t.id] })],
);

export const metaInsightsDaily = pgTable(
  "meta_insights_daily",
  {
    brandId: uuid("brand_id").notNull().references(() => brands.id, { onDelete: "cascade" }),
    adId: text("ad_id").notNull(),
    campaignId: text("campaign_id"),
    date: date("date", { mode: "string" }).notNull(),
    spend: money("spend").notNull().default(0),
    impressions: integer("impressions").notNull().default(0),
    clicks: integer("clicks").notNull().default(0), // link clicks
    purchases: numeric("purchases", { precision: 12, scale: 2, mode: "number" }).notNull().default(0),
    purchaseValue: money("purchase_value").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.brandId, t.adId, t.date] }), index("meta_insights_brand_date").on(t.brandId, t.date)],
);

// ---------------------------------------------------------------- Landing page enquiries
export const leads = pgTable(
  "leads",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    email: text("email").notNull(),
    brand: text("brand").notNull(),
    storeUrl: text("store_url"),
    message: text("message"),
    status: text("status").$type<"new" | "contacted" | "closed">().notNull().default("new"),
    createdAt: tz("created_at").notNull().defaultNow(),
  },
  (t) => [index("leads_created").on(t.createdAt)],
);

// ---------------------------------------------------------------- Invite links (owners share; people sign up with them)
/** A brand login (role "brand") sees only the brands listed here. Owners and operators see every brand and have no rows. */
export const memberBrands = pgTable(
  "member_brands",
  {
    memberId: uuid("member_id").notNull().references(() => members.id, { onDelete: "cascade" }),
    brandId: uuid("brand_id").notNull().references(() => brands.id, { onDelete: "cascade" }),
    createdAt: tz("created_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.memberId, t.brandId] })],
);

export const invites = pgTable(
  "invites",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    codeHash: text("code_hash").notNull().unique(), // sha256(code); the code itself only lives in the link
    hint: text("hint").notNull(), // last 4 chars, so owners can tell links apart
    role: text("role").notNull().default("operator"),
    brandId: uuid("brand_id").references(() => brands.id, { onDelete: "cascade" }), // set: whoever signs up sees this brand only
    maxUses: integer("max_uses").notNull().default(10),
    uses: integer("uses").notNull().default(0),
    expiresAt: tz("expires_at").notNull(),
    revokedAt: tz("revoked_at"),
    createdBy: uuid("created_by").references(() => members.id, { onDelete: "set null" }),
    createdAt: tz("created_at").notNull().defaultNow(),
  },
  (t) => [index("invites_created").on(t.createdAt)],
);

// ---------------------------------------------------------------- The brand's own product list (line sheet, website, typed costs): one row per SKU
export const brandProducts = pgTable(
  "brand_products",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    brandId: uuid("brand_id").notNull().references(() => brands.id, { onDelete: "cascade" }),
    key: text("key").notNull(), // lower-case SKU, or the name + variant when there is no SKU
    sku: text("sku"),
    name: text("name").notNull(),
    variant: text("variant"),
    barcode: text("barcode"),
    image: text("image"), // a picture URL from the sheet, or /api/assets/<id> for a picture inside the file
    cost: money("cost"),
    wholesale: money("wholesale"),
    retail: money("retail"),
    stock: integer("stock"),
    description: text("description"),
    category: text("category"),
    casePack: integer("case_pack"),
    moq: integer("moq"),
    leadTimeDays: integer("lead_time_days"),
    shipFrom: text("ship_from"),
    weightG: integer("weight_g"),
    sheet: jsonb("sheet").$type<ProductSheet>(), // the retail linesheet fields that are not their own columns
    variantId: gid("variant_id"), // the Shopify variant with the same SKU, when there is one
    source: text("source").notNull(), // line sheet | website | typed
    file: text("file"),
    updatedBy: uuid("updated_by").references(() => members.id, { onDelete: "set null" }),
    updatedAt: tz("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("brand_products_key").on(t.brandId, t.key)],
);

/** Online Retail linesheet only. Not the Shopify catalog and not the brand's other product list. */
export const onlineRetailProducts = pgTable(
  "online_retail_products",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    brandId: uuid("brand_id").notNull().references(() => brands.id, { onDelete: "cascade" }),
    position: integer("position").notNull().default(0),
    key: text("key").notNull(),
    name: text("name").notNull(),
    sku: text("sku"),
    barcode: text("barcode"),
    image: text("image"),
    description: text("description"),
    category: text("category"),
    wholesale: money("wholesale"),
    retail: money("retail"),
    weightG: integer("weight_g"),
    sheet: jsonb("sheet").$type<ProductSheet>(),
    file: text("file"),
    updatedBy: uuid("updated_by").references(() => members.id, { onDelete: "set null" }),
    updatedAt: tz("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("online_retail_products_key").on(t.brandId, t.key)],
);

/** A retailer this brand is selling through, or can apply to. Sales are summed from its orders. */
export const onlineRetailRetailers = pgTable(
  "online_retail_retailers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    brandId: uuid("brand_id").notNull().references(() => brands.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    category: text("category"),
    channel: text("channel").notNull().default("online"), // online | offline
    market: text("market"),
    reviewTime: text("review_time"),
    status: text("status").notNull().default("available"), // live | available | review
    createdAt: tz("created_at").notNull().defaultNow(),
  },
  (t) => [index("online_retail_retailers_brand").on(t.brandId)],
);

/** A purchase order from one retailer. The dashboard totals are sums of these rows. */
export const onlineRetailOrders = pgTable(
  "online_retail_orders",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    brandId: uuid("brand_id").notNull().references(() => brands.id, { onDelete: "cascade" }),
    retailerId: uuid("retailer_id").references(() => onlineRetailRetailers.id, { onDelete: "set null" }),
    number: text("number").notNull(),
    orderedAt: tz("ordered_at").notNull(),
    units: integer("units").notNull(),
    total: money("total").notNull(),
    status: text("status").notNull(), // processing | edi | shipped | delivered
  },
  (t) => [uniqueIndex("online_retail_orders_number").on(t.brandId, t.number), index("online_retail_orders_brand").on(t.brandId, t.orderedAt)],
);

/** A charge for this brand. Channel says whether it belongs to online retail. */
export const onlineRetailInvoices = pgTable(
  "online_retail_invoices",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    brandId: uuid("brand_id").notNull().references(() => brands.id, { onDelete: "cascade" }),
    channel: text("channel").notNull().default("online"), // online | store
    description: text("description").notNull(),
    amount: money("amount").notNull(),
    status: text("status").notNull(), // paid | open | void
    issuedAt: tz("issued_at").notNull(),
  },
  (t) => [index("online_retail_invoices_brand").on(t.brandId, t.issuedAt)],
);

// ---------------------------------------------------------------- Brand assets uploaded during onboarding (deck, logos, imagery…)
const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => "bytea" });
export type AssetKind = "deck" | "logo" | "imagery" | "video" | "guidelines" | "voice" | "character" | "competitor" | "linesheet" | "doc";
export const brandAssets = pgTable(
  "brand_assets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    brandId: uuid("brand_id").notNull().references(() => brands.id, { onDelete: "cascade" }),
    kind: text("kind").$type<AssetKind>().notNull(),
    name: text("name").notNull(),
    mime: text("mime").notNull(),
    size: integer("size").notNull(),
    data: bytea("data").notNull(),
    thumb: bytea("thumb"), // a small JPEG (480 px) for lists, made once
    meta: jsonb("meta").$type<{ width?: number; height?: number; pages?: number; ai?: boolean; finished?: boolean; look?: string; prompt?: string; product?: string; seconds?: number; edit?: string; cost?: number; engine?: string; sound?: boolean; consent?: { by: string; at: string }; voice?: string; job?: string; character?: { description: string; uploaded?: boolean }; competitor?: string; note?: string; plan?: string; ref?: boolean; from?: string; scene?: string; libId?: string; format?: string; n?: number; source?: "adlib" | "shot"; tile?: number; stored?: string; check?: AdCheck; concept?: { angle: string; headline: string; sub: string; callouts: string[]; facts: string[] }; ad?: string; template?: boolean; preset?: { id: string; name: string };
      ig?: { id: string; permalink: string; likes: number | null; comments: number | null; at: string; kind: string };
      pending?: boolean; rows?: number; mapping?: Record<string, string>; ugc?: { post: string; role: "source" | "ad" | "cover" } }>().notNull().default({}),
    createdBy: uuid("created_by").references(() => members.id, { onDelete: "set null" }),
    createdAt: tz("created_at").notNull().defaultNow(),
  },
  (t) => [index("brand_assets_brand").on(t.brandId, t.kind)],
);

// ---------------------------------------------------------------- Notes the agents write from a brand's numbers (cached; rewritten when the numbers change)
export const agentNotes = pgTable(
  "agent_notes",
  {
    brandId: uuid("brand_id").notNull().references(() => brands.id, { onDelete: "cascade" }),
    key: text("key").notNull(), // performance | overview | sync | signals
    factsHash: text("facts_hash").notNull(),
    body: jsonb("body").$type<Record<string, unknown>>().notNull(),
    model: text("model"),
    createdAt: tz("created_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.brandId, t.key] })],
);

// ---------------------------------------------------------------- Creative studio: batches of ads Remy writes from a signal or an idea
export type AdStatus = "review" | "approved" | "rejected";
/** An Editor layer. Sizes are px at 1080 wide; x, y, w are fractions of the artboard. `display` is the bold ad face; `role` says which part of the ad's copy it carries. */
export type Layer = {
  id: string; kind: "text" | "button" | "badge" | "logo"; text: string; x: number; y: number; w: number; size: number; font: "serif" | "sans" | "display" | "condensed"; color: string;
  bg?: string; weight?: number; align?: "left" | "center" | "right"; src?: string; shadow?: boolean; tracking?: number; upper?: boolean; role?: string;
  opacity?: number; bullet?: boolean; // opacity: a see-through giant word; bullet: a round tick before the line (benefit lists)
  h?: number; // the height of its box (fraction of the artboard), when it was measured off a finished ad — type is fitted inside it
  behind?: boolean; // the type sits behind the product: the photo's subject is drawn over it where they overlap
};
/**
 * An ad's design: the photo (or clip) from Shoots with type layers on it. `overlay` / `overlayTop` darken the bottom / top behind type.
 * `card` is the finished PNG drawn from the layers; `pending` while it's being made; `copy` and `layout` let the Editor switch layouts.
 */
/** One card of a carousel ad: its own square picture, its headline under it and a line of description (what Meta shows per card). */
export type CarouselCard = { headline: string; text: string; image: string | null };
export type AdDesign = {
  cards?: CarouselCard[]; // a carousel ad's cards, in order (the first is also the ad's picture)
  image: string | null; overlay: number; layers: Layer[]; overlayTop?: number; card?: string | null; pending?: boolean; layout?: string;
  copy?: { headline: string; subline: string; tagline: string; note: string; brand: string; cta: string; word?: string; benefits?: string[] }; video?: string | null;
  look?: string; // the ad look its photo was shot in — the card becomes that style's example in the picker
  /** An ad cut from a creator's live video: which post, whose, what kind of cut and which stretches of the original. */
  ugc?: { post: string; handle: string; creator: string; kind: string; name: string; seconds: number; parts: { from: number; to: number }[]; plan?: string; at?: number }; // plan + at: which planned ad it is, wherever it is filed
  /** A product shot on a plain background: the photo is drawn whole inside this box (fractions of the card), on `bg` or the soft default field, so the type never lands on the product. */
  fit?: { x: number; y: number; w: number; h: number } | null; bg?: string | null;
  /** Where the product is inside that photo (fractions of the photo) and the photo's width ÷ height: the product is drawn to fill the box, not the photo's empty margins. */
  crop?: { x: number; y: number; w: number; h: number; ar: number } | null;
  /** The ad as Creatomate's editor last saved it (RenderScript), its pictures written as "asset:<id>" — so it reopens as layers, not one picture. */
  script?: Record<string, unknown> | null;
  split?: number; // 2: taken apart from a finished ad by measuring each piece of type's box
};
export const adBatches = pgTable(
  "ad_batches",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    brandId: uuid("brand_id").notNull().references(() => brands.id, { onDelete: "cascade" }),
    signal: text("signal"), // signal key it came from, or null for a free idea
    title: text("title").notNull(),
    brief: text("brief").notNull(),
    audience: text("audience").notNull(),
    evidence: jsonb("evidence").$type<[string, string][]>().notNull().default([]),
    createdBy: uuid("created_by").references(() => members.id, { onDelete: "set null" }),
    createdAt: tz("created_at").notNull().defaultNow(),
  },
  (t) => [index("ad_batches_brand").on(t.brandId, t.createdAt)],
);
export const ads = pgTable(
  "ads",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    batchId: uuid("batch_id").notNull().references(() => adBatches.id, { onDelete: "cascade" }),
    brandId: uuid("brand_id").notNull().references(() => brands.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    format: text("format").$type<"static" | "video" | "ugc" | "carousel">().notNull(),
    hook: text("hook").notNull(),
    primaryText: text("primary_text").notNull(),
    headline: text("headline").notNull(),
    cta: text("cta").notNull(),
    offer: text("offer").notNull(),
    product: text("product"),
    imageUrl: text("image_url"),
    why: text("why").notNull(),
    status: text("status").$type<AdStatus>().notNull().default("review"),
    note: text("note"), // why it was rejected — Remy reads it on Redo
    edited: boolean("edited").notNull().default(false),
    design: jsonb("design").$type<AdDesign>(), // the Editor's layers; null until someone opens it
    updatedAt: tz("updated_at").notNull().defaultNow(),
  },
  (t) => [index("ads_batch").on(t.batchId, t.position)],
);

// ---------------------------------------------------------------- Optimize & repeat: weekly changes the agents propose, the team approves, and Kaviar checks a week later
export type ChangeKind = "hold" | "shift" | "refresh" | "pause" | "scale" | "add";
/**
 * What a change points at. `sure` marks one Kaviar may decide alone (two sources agree, or the fact is stock). `fromCampaignId` and
 * `share` say where a budget move comes from and how much of that budget. `applied` is what Kaviar changed on Meta — with the values
 * before, so it can be undone — and `applyError` why a try failed.
 */
export type ChangeTarget = {
  campaignId?: string; adId?: string; signal?: string; product?: string; baseline?: number;
  sure?: boolean; fromCampaignId?: string; share?: number;
  applied?: { at: string; note: string; prev: { id: string; field: "status" | "daily_budget"; value: string }[] }; applyError?: string;
};
export type ChangeStatus = "proposed" | "approved" | "skipped" | "applied";
export const optimizeChanges = pgTable(
  "optimize_changes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    brandId: uuid("brand_id").notNull().references(() => brands.id, { onDelete: "cascade" }),
    week: date("week").notNull(), // Monday of the week it was proposed (brand time zone)
    key: text("key").notNull(), // stable per week, so re-proposing never duplicates
    kind: text("kind").$type<ChangeKind>().notNull(),
    title: text("title").notNull(),
    why: text("why").notNull(),
    before: text("before").notNull(),
    after: text("after").notNull(),
    target: jsonb("target").$type<ChangeTarget>().notNull().default({}),
    status: text("status").$type<ChangeStatus>().notNull().default("proposed"),
    decidedBy: uuid("decided_by").references(() => members.id, { onDelete: "set null" }),
    decidedAt: tz("decided_at"),
    appliedAt: tz("applied_at"),
    result: jsonb("result").$type<{ verdict: "worked" | "didnt" | "too-early"; detail: string; checkedAt: string }>(),
    createdAt: tz("created_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("optimize_changes_key").on(t.brandId, t.week, t.key)],
);

// ---------------------------------------------------------------- Store builder: one build per brand — setup choices, Remy's content, progress, decisions and Otto's QA
export type StoreContent = {
  announcement: string;
  heroOptions: string[]; hero: string; subline: string; cta: string;
  promises: { title: string; body: string }[];
  bestsellersTitle: string;
  story: { title: string; body: string };
  faq: { q: string; a: string }[];
  newsletter: { title: string; body: string };
  nav: string[];
  aboutPage: string;
  photos?: StorePhotos;
};
/** The store's own photos (brand asset ids), shot from the real product photos: hero, story, and a lifestyle shot per product title. */
export type StorePhotos = { hero?: string; story?: string; products?: Record<string, string>; look?: string };
// "needs" = waiting on a person (a photo, a merchant approval, the final review); ms = how long the stage took.
export type BuildTask = { key: string; label: string; agent: "iris" | "cleo" | "remy" | "otto" | "you"; status: "waiting" | "running" | "done" | "error" | "needs"; detail: string; ms?: number; at?: string };
export const storeBuilds = pgTable("store_builds", {
  brandId: uuid("brand_id").primaryKey().references(() => brands.id, { onDelete: "cascade" }),
  theme: text("theme").notNull().default("kaviar-starter"),
  pages: jsonb("pages").$type<string[]>().notNull().default(["home", "products", "collections", "story", "contact", "policies"]),
  apps: jsonb("apps").$type<Record<string, boolean>>().notNull().default({}),
  tasks: jsonb("tasks").$type<BuildTask[]>().notNull().default([]),
  content: jsonb("content").$type<StoreContent>(),
  approved: jsonb("approved").$type<string[]>().notNull().default([]),
  // Every revision of the content (for undo and Compare), what changed and who, and comments pinned to sections.
  history: jsonb("history").$type<{ rev: number; at: string; content: StoreContent }[]>().notNull().default([]),
  log: jsonb("log").$type<{ rev: number; at: string; who: string; agent: "remy" | "cleo" | "otto" | "iris" | "you"; what: string; scope: string | null }[]>().notNull().default([]),
  comments: jsonb("comments").$type<{ id: string; at: string; who: string; section: string; text: string; done?: boolean }[]>().notNull().default([]),
  startedAt: tz("started_at"),
  finishedAt: tz("finished_at"),
  updatedAt: tz("updated_at").notNull().defaultNow(),
});

// ---------------------------------------------------------------- Shoots: the brand's node flow (board 17c), shared by the whole team
export type ShootSource = "product" | "data" | "brand" | "wins" | "character" | "none";
/** Shoots v1: one of each node at fixed places (converted to the graph on load). */
export type ShootFlowV1 = {
  template: string | null; product: string | null; off: string[]; rules: { text: string; on: boolean }[]; brandRules: string[]; strict: boolean; strongOnly: boolean; rerun: boolean;
  reference: { id: string; note: string; close: boolean } | null; prompt: string; segments: { text: string; source: ShootSource }[] | null; promptFor: string | null;
  length: "short" | "medium" | "detailed"; scene: string; aspect: "4:5" | "9:16" | "1:1"; n: number;
  video: { move: string; seconds: 5 | 10; aspect: "9:16" | "1:1"; n: number; from: string | null }; send: string | null; picked: string[] | null;
  last: { at: string; photos: string[]; clips: string[]; flagged: number; cost: number; value: string | null } | null;
};
export type ShootNodeType = "product" | "character" | "data" | "brand" | "wins" | "reference" | "prompt" | "story" | "photo" | "video" | "sound" | "cut" | "check" | "send";
/** One node's settings; each type uses its own fields. `out` = asset ids its last run made. */
export type ShootNodeCfg = {
  characterId?: string | null;                                                  // character: the person (a character sheet or a real creator’s photo)
  product?: string | null; item?: { title: string; url: string; price: number | null; stock: number | null }; // product: its Shopify image URL (+ the row, when picked by search)
  signal?: string | null; rules?: { text: string; on: boolean }[]; rerun?: boolean; value?: string | null; // data signal (value = the number at the last run)
  strict?: boolean; brandRules?: string[];                                     // brand kit
  strongOnly?: boolean;                                                        // what wins
  reference?: { id: string; note: string; close: boolean } | null;             // reference
  prompt?: string; segments?: { text: string; source: ShootSource }[] | null; promptFor?: string | null; length?: "short" | "medium" | "detailed"; scene?: string; voiceLine?: string; // prompt
  aspect?: "4:5" | "9:16" | "1:1"; n?: number;                                 // photo, video
  move?: string; seconds?: number; from?: string | null;                       // video (from = start-frame asset)
  send?: string | null; picked?: string[] | null;                              // send to (null = brand assets)
  music?: string; voice?: string; voiceStyle?: string; voiceId?: string | null; // voice + music (made with the clip; voiceId = a brand voice sample)
  out?: string[]; at?: string | null;
  res?: "480p" | "720p" | "1080p"; model?: string;                             // video quality; clip model (Wan 3.0 Prime when unset)
  jobs?: { id: string; at: string; seconds: number; sound: boolean; res: string; product: string | null; prompt: string; voice: string | null; scene?: string; model?: string }[]; // clips still rendering (scene = a storyboard scene)
  style?: string; shotCount?: number | null; plan?: ShotPlan | null;            // video direction: shooting style ("auto" = from the scene), shots per clip (null = auto), Remy's shot list
  adLength?: number; framework?: string; look?: string; hookCount?: number; storyboard?: Story | null; // storyboard: a full ad's script and scenes
  captions?: boolean; endCard?: boolean; keepSound?: boolean;                 // final cut
  sceneOut?: Record<string, string>;                                           // video fed by a storyboard: the latest clip per scene
  creative?: AdPlan | null; creativeFor?: string | null;                       // prompt (or photo with no prompt): the plan a finished ad is made from, and the inputs it was made for
  conceptOf?: Record<string, number>;                                          // photo: which concept of the plan each picture is
  templates?: string[];                                                        // with the plan: the imported ad templates its ads follow, one each in turn
  hfPreset?: { id: string; name: string; cover?: string | null } | null;       // photo: a Higgsfield Marketing Studio preset it renders with (Sunburst or Flare)
};
/** One ad of a creative plan: the idea (Iris), then how it looks and what it says (Remy). `adId` = the campaign ad it is the picture for; `template` = the imported ad whose layout it follows. */
export type AdConcept = {
  angle: string; insight: string; message: string;
  headline: string; sub: string; callouts: string[]; cta: string;
  scene: string; light: string; palette: string; type: string; layout: string;
  adId?: string | null; template?: string | null;
  card?: number | null; cards?: number | null; // a carousel card: which one (from 0) of how many
  frame?: boolean; motion?: string; // a video ad's beat: its opening frame (drawn without words) and how it moves
};
/** What a set of finished ads is made from: what is true of the brand and the pack, who it is for, and one concept per ad. */
export type AdPlan = {
  brand: string; pack: string; formula: string; voice: string; audience: string;
  facts: { fact: string; source: "pack" | "store" | "research" }[]; never: string[];
  concepts: AdConcept[]; at: string;
};
/** One scene of a full ad: what to show (keyframe), how it moves, what's said and what's on screen. `frame` is the keyframe asset. */
export type StoryScene = { id: string; purpose: string; seconds: number; camera: string; keyframe: string; motion: string; line: string; caption: string; person: boolean; frame?: string | null };
export type Story = {
  title: string; logline: string; framework: string; look: string; length: number; bible: string; voice: string;
  scenes: StoryScene[]; end: { headline: string; sub: string; cta: string; offer: string }; hooks: string[]; why: string; at: string;
};
/** One shot in a clip's shot list (seconds from the clip start). */
export type DirShot = { from: number; to: number; size: string; angle: string; move: string; action: string; line?: string };
export type ShotPlan = { style: string; seconds: number; shots: DirShot[]; why: string; at: string };
export type ShootNode = { id: string; type: ShootNodeType; x: number; y: number; cfg: ShootNodeCfg };
export type ShootEdge = { id: string; from: string; to: string; fh: string; th: string };
/** Shoots v2: a real graph — nodes anywhere, wires the team draws; Run flow follows the wires. */
export type ShootFlow = { v: 2; nodes: ShootNode[]; edges: ShootEdge[]; last: { at: string; photos: number; clips: number; flagged: number; cost: number } | null };
export const shootFlows = pgTable("shoot_flows", {
  brandId: uuid("brand_id").primaryKey().references(() => brands.id, { onDelete: "cascade" }),
  flow: jsonb("flow").$type<ShootFlow | ShootFlowV1>().notNull(),
  updatedBy: uuid("updated_by").references(() => members.id, { onDelete: "set null" }),
  updatedAt: tz("updated_at").notNull().defaultNow(),
});

// ---------------------------------------------------------------- Market research: demand, buyers, competitors and their ads, and a message test — per product and market
export const marketResearch = pgTable(
  "market_research",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    brandId: uuid("brand_id").notNull().references(() => brands.id, { onDelete: "cascade" }),
    subject: text("subject").notNull().default(""), // a product title, or "" for the whole brand
    market: text("market").notNull().default("US"),
    status: text("status").$type<"running" | "done" | "error">().notNull().default("running"),
    steps: jsonb("steps").$type<Step[]>().notNull().default([]),
    report: jsonb("report").$type<MarketReport>(),
    rivals: jsonb("rivals").$type<RivalAds[]>().notNull().default([]),
    manual: jsonb("manual").$type<ManualAd[]>().notNull().default([]),
    adsRead: jsonb("ads_read").$type<AdsRead>(),
    evidence: jsonb("evidence").$type<Evidence[]>().notNull().default([]), // measured numbers the findings and hypotheses stand on
    plan: jsonb("plan").$type<TestPlan>(),
    positioning: jsonb("positioning").$type<Positioning>(),
    error: text("error"),
    createdBy: uuid("created_by").references(() => members.id, { onDelete: "set null" }),
    startedAt: tz("started_at"),
    finishedAt: tz("finished_at"),
    updatedAt: tz("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("market_research_subject").on(t.brandId, t.subject, t.market)],
);

// ---------------------------------------------------------------- Audience test: small agents built to behave like a brand's audience, and the ads shown to them before any spend
export const audiencePanels = pgTable(
  "audience_panels",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    brandId: uuid("brand_id").notNull().references(() => brands.id, { onDelete: "cascade" }),
    kind: text("kind").$type<PanelKind>().notNull(),
    status: text("status").$type<"running" | "done" | "error">().notNull().default("running"),
    panel: jsonb("panel").$type<PanelBody>(),
    calibration: jsonb("calibration").$type<Calibration>(),
    error: text("error"),
    createdBy: uuid("created_by").references(() => members.id, { onDelete: "set null" }),
    startedAt: tz("started_at"),
    finishedAt: tz("finished_at"),
    updatedAt: tz("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("audience_panels_kind").on(t.brandId, t.kind)],
);
export const audienceTests = pgTable(
  "audience_tests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    brandId: uuid("brand_id").notNull().references(() => brands.id, { onDelete: "cascade" }),
    panelId: uuid("panel_id").notNull().references(() => audiencePanels.id, { onDelete: "cascade" }),
    purpose: text("purpose").$type<"test" | "calibration">().notNull().default("test"),
    title: text("title").notNull(),
    source: jsonb("source").$type<TestSource>().notNull(),
    personas: jsonb("personas").$type<Persona[]>().notNull().default([]), // the panel as it was when the test ran
    items: jsonb("items").$type<TestItem[]>().notNull().default([]),
    reactions: jsonb("reactions").$type<Reaction[]>().notNull().default([]),
    progress: jsonb("progress").$type<{ done: number; total: number; failed: number }>().notNull().default({ done: 0, total: 0, failed: 0 }),
    result: jsonb("result").$type<TestResult>(),
    status: text("status").$type<"running" | "done" | "error">().notNull().default("running"),
    error: text("error"),
    createdBy: uuid("created_by").references(() => members.id, { onDelete: "set null" }),
    startedAt: tz("started_at"),
    finishedAt: tz("finished_at"),
    createdAt: tz("created_at").notNull().defaultNow(),
    updatedAt: tz("updated_at").notNull().defaultNow(),
  },
  (t) => [index("audience_tests_brand").on(t.brandId, t.createdAt)],
);

// ---------------------------------------------------------------- SEO & AI search: one row per field on the Shopify store that should change
export type FixKind = "search_title" | "search_description" | "alt" | "thin";
export type FixStatus = "proposed" | "applied" | "skipped";
export const storeFixes = pgTable(
  "store_fixes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    brandId: uuid("brand_id").notNull().references(() => brands.id, { onDelete: "cascade" }),
    key: text("key").notNull(), // kind:product[:picture] — one row per field, so checking again never duplicates
    kind: text("kind").$type<FixKind>().notNull(),
    productGid: text("product_gid").notNull(),
    productTitle: text("product_title").notNull(),
    handle: text("handle"),
    image: text("image"), // the product's picture; for "alt", the picture being described
    mediaGid: text("media_gid"),
    problem: text("problem").notNull(), // what the check found, in plain words — written by code
    before: text("before").notNull().default(""), // what the store says now ("" = empty)
    after: text("after"), // Cleo's replacement; null until written ("thin" never gets one — it needs the brand's own facts)
    status: text("status").$type<FixStatus>().notNull().default("proposed"),
    by: text("by").$type<"team" | "autopilot">(),
    decidedBy: uuid("decided_by").references(() => members.id, { onDelete: "set null" }),
    appliedAt: tz("applied_at"),
    error: text("error"),
    createdAt: tz("created_at").notNull().defaultNow(),
    updatedAt: tz("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("store_fixes_key").on(t.brandId, t.key), index("store_fixes_brand").on(t.brandId, t.status)],
);

// ---------------------------------------------------------------- Creators: people who shoot content from a brief. They sign in to the creator portal, never to Kaviar itself.
export const creators = pgTable("creators", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  niche: text("niche"),
  country: text("country"),
  handles: jsonb("handles").$type<Handle[]>().notNull().default([]),
  rate: money("rate"), // what they ask per video, in USD
  address: text("address"), // where a product is shipped
  isSample: boolean("is_sample").notNull().default(false), // example people shown until the real creator list is connected
  passwordHash: text("password_hash"), // null until they are invited, or when they only sign in with Google
  googleSub: text("google_sub").unique(), // Google account this creator signs in with
  invitedAt: tz("invited_at"),
  appliedAt: tz("applied_at"), // signed up by themselves on the creators page
  approvedAt: tz("approved_at"), // null until Kaviar approves a self-serve signup
  seenAt: tz("seen_at"),
  createdAt: tz("created_at").notNull().defaultNow(),
});

export const creatorSessions = pgTable("creator_sessions", {
  id: text("id").primaryKey(), // sha256(token)
  creatorId: uuid("creator_id").notNull().references(() => creators.id, { onDelete: "cascade" }),
  expiresAt: tz("expires_at").notNull(),
  createdAt: tz("created_at").notNull().defaultNow(),
});

/** One-time sign-in codes emailed to a creator. Only a hash is kept; a code works once, for ten minutes. */
export const creatorCodes = pgTable(
  "creator_codes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    creatorId: uuid("creator_id").notNull().references(() => creators.id, { onDelete: "cascade" }),
    codeHash: text("code_hash").notNull(),
    tries: integer("tries").notNull().default(0),
    expiresAt: tz("expires_at").notNull(),
    usedAt: tz("used_at"),
    createdAt: tz("created_at").notNull().defaultNow(),
  },
  (t) => [index("creator_codes_creator").on(t.creatorId, t.createdAt)],
);

export const creatorBoards = pgTable(
  "creator_boards",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    brandId: uuid("brand_id").notNull().references(() => brands.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    position: integer("position").notNull().default(0),
    createdAt: tz("created_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("creator_boards_name").on(t.brandId, t.name)],
);

/** A competitor ad saved for a brand. Its words are kept 30 days at most (the source's terms); its media stay where they are. */
export const creatorAds = pgTable(
  "creator_ads",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    brandId: uuid("brand_id").notNull().references(() => brands.id, { onDelete: "cascade" }),
    boardId: uuid("board_id").references(() => creatorBoards.id, { onDelete: "set null" }),
    adId: text("ad_id").notNull(),
    ad: jsonb("ad").$type<RefAd>().notNull(),
    savedBy: uuid("saved_by").references(() => members.id, { onDelete: "set null" }),
    savedAt: tz("saved_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("creator_ads_ad").on(t.brandId, t.adId)],
);

export const creatorBriefs = pgTable(
  "creator_briefs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    brandId: uuid("brand_id").notNull().references(() => brands.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    ad: jsonb("ad").$type<RefAd | null>(),
    body: jsonb("body").$type<BriefBody>().notNull(),
    terms: jsonb("terms").$type<BriefTerms>().notNull(),
    createdBy: uuid("created_by").references(() => members.id, { onDelete: "set null" }),
    createdAt: tz("created_at").notNull().defaultNow(),
    updatedAt: tz("updated_at").notNull().defaultNow(),
  },
  (t) => [index("creator_briefs_brand").on(t.brandId, t.updatedAt)],
);

/** One creator on one brief: where they are, and everything that happened, in order. */
export const creatorSends = pgTable(
  "creator_sends",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    briefId: uuid("brief_id").notNull().references(() => creatorBriefs.id, { onDelete: "cascade" }),
    creatorId: uuid("creator_id").notNull().references(() => creators.id, { onDelete: "cascade" }),
    status: text("status").$type<SendStatus>().notNull().default("sent"),
    fee: money("fee"),
    events: jsonb("events").$type<SendEvent[]>().notNull().default([]),
    shipping: jsonb("shipping").$type<Shipping | null>(), // the product sent to the creator
    agreement: jsonb("agreement").$type<Agreement | null>(), // what they signed when they accepted
    createdAt: tz("created_at").notNull().defaultNow(),
    updatedAt: tz("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("creator_sends_one").on(t.briefId, t.creatorId), index("creator_sends_creator").on(t.creatorId)],
);

/** A file a creator sent for one deliverable. A new version is a new row; the bytes live in storage. */
export const creatorUploads = pgTable(
  "creator_uploads",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sendId: uuid("send_id").notNull().references(() => creatorSends.id, { onDelete: "cascade" }),
    slot: integer("slot").notNull(), // which deliverable; -1 is raw footage
    version: integer("version").notNull().default(1),
    name: text("name").notNull(),
    mime: text("mime").notNull(),
    size: bigint("size", { mode: "number" }).notNull(),
    stored: text("stored"), // the path in storage; null while the bytes sit in `data` (local development)
    data: bytea("data"),
    note: text("note"),
    status: text("status").$type<UploadStatus>().notNull().default("review"),
    notes: jsonb("notes").$type<UploadNote[]>().notNull().default([]),
    assetId: uuid("asset_id"), // the brand file made from it once approved
    createdAt: tz("created_at").notNull().defaultNow(),
    reviewedAt: tz("reviewed_at"),
  },
  (t) => [index("creator_uploads_send").on(t.sendId, t.slot, t.version)],
);

/**
 * An ad the team made from a creator's video. Variations stay with the team until one is published; a published ad shows in the brand
 * portal. The file lives in storage.
 */
export const ugcAds = pgTable(
  "ugc_ads",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    brandId: uuid("brand_id").notNull().references(() => brands.id, { onDelete: "cascade" }),
    briefId: uuid("brief_id").notNull().references(() => creatorBriefs.id, { onDelete: "cascade" }),
    uploadId: uuid("upload_id").references(() => creatorUploads.id, { onDelete: "set null" }), // the creator's video it was cut from
    name: text("name").notNull(),
    mime: text("mime").notNull(),
    size: bigint("size", { mode: "number" }).notNull(),
    stored: text("stored"), // the path in storage; null while the bytes sit in `data` (local development)
    data: bytea("data"),
    publishedAt: tz("published_at"),
    createdBy: uuid("created_by").references(() => members.id, { onDelete: "set null" }),
    createdAt: tz("created_at").notNull().defaultNow(),
  },
  (t) => [index("ugc_ads_brief").on(t.briefId, t.createdAt), index("ugc_ads_brand").on(t.brandId, t.publishedAt)],
);

/** Every email to a creator. Until sending is connected a row is "held": written, shown to the team, not sent. */
export type CreatorEmailStatus = "held" | "failed" | "sent" | "delivered" | "opened" | "clicked" | "bounced";
export type CreatorEmailKind = "invite" | "reminder" | "changes" | "approved" | "shipped" | "joined" | "applied" | "updated";
export type CreatorEventKind =
  | "sent" | "delivered" | "bounced" | "opened" | "clicked" | "landed" | "signed_up" | "confirmed" | "guideline_sent" | "guideline_read" | "ugc_submitted"
  | "agent_drafted" | "agent_sent" | "reply_read" | "unsubscribed" | "address_changed" | "checked";
export const creatorEmails = pgTable(
  "creator_emails",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    creatorId: uuid("creator_id").notNull().references(() => creators.id, { onDelete: "cascade" }),
    sendId: uuid("send_id").references(() => creatorSends.id, { onDelete: "cascade" }),
    kind: text("kind").$type<CreatorEmailKind>().notNull(),
    toEmail: text("to_email").notNull(),
    subject: text("subject").notNull(),
    body: text("body").notNull(),
    button: text("button"), // the label on the link to their portal, kept so a retry sends the same email
    providerId: text("provider_id"), // the email service's id for it: delivery news is matched on this
    status: text("status").$type<CreatorEmailStatus>().notNull().default("held"),
    events: jsonb("events").$type<{ at: string; kind: CreatorEmailStatus }[]>().notNull().default([]),
    createdAt: tz("created_at").notNull().defaultNow(),
  },
  (t) => [index("creator_emails_send").on(t.sendId), index("creator_emails_creator").on(t.creatorId, t.createdAt), index("creator_emails_provider").on(t.providerId)],
);

// ---------------------------------------------------------------- Kay & Co creator system. Roster and campaigns live here; Creative Studio briefs stay in creator_briefs.
const stamp = (name: string) => timestamp(name, { withTimezone: false, mode: "date" });
const dec = (name: string, precision: number, scale: number) => numeric(name, { precision, scale, mode: "number" });

export const influencers = pgTable(
  "influencers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    handle: text("handle").notNull(),
    platform: text("platform").notNull(),
    name: text("name"),
    email: text("email"),
    contactMethods: jsonb("contact_methods"),
    followers: integer("followers").notNull().default(0),
    engagementRate: dec("engagement_rate", 5, 2),
    niche: text("niche").array(),
    audienceDemographics: jsonb("audience_demographics"),
    externalRef: text("external_ref"),
    createdAt: stamp("created_at").notNull().defaultNow(),
    updatedAt: stamp("updated_at").notNull().defaultNow(),
    imageUrl: text("image_url"),
    isVerified: boolean("is_verified"),
    locationCity: text("location_city"),
    locationCountry: text("location_country"),
    platformAccountType: text("platform_account_type"),
    profileUrl: text("profile_url"),
    workPlatformId: text("work_platform_id"),
    kalodataCreatorId: text("kalodata_creator_id"),
  },
  (t) => [uniqueIndex("influencers_platform_handle").on(t.platform, t.handle), index("influencers_platform").on(t.platform), index("influencers_followers").on(t.followers), index("influencers_kalodata").on(t.kalodataCreatorId)],
);

export const tiktokKalodataCreators = pgTable(
  "tiktok_kalodata_creators",
  {
    creatorId: text("creator_id").primaryKey(),
    username: text("username").notNull(),
    nickname: text("nickname").notNull().default(""),
    followers: integer("followers"),
    revenue: dec("revenue", 14, 2),
    revenueGrowthRate: dec("revenue_growth_rate", 12, 4),
    contentViews: bigint("content_views", { mode: "number" }),
    salesVolume: bigint("sales_volume", { mode: "number" }),
    videoRevenue: dec("video_revenue", 14, 2),
    liveRevenue: dec("live_revenue", 14, 2),
    level: integer("level").notNull().default(0),
    sourceRange: text("source_range").notNull(),
    firstRange: text("first_range").notNull(),
    lastRange: text("last_range").notNull(),
    pulledAt: stamp("pulled_at").notNull().defaultNow(),
    updatedAt: stamp("updated_at").notNull().defaultNow(),
    email: text("email"),
    rank: jsonb("rank"),
    region: text("region").notNull().default("US"),
  },
  (t) => [index("tiktok_kalodata_creators_username").on(t.username), index("tiktok_kalodata_creators_level").on(t.level), index("tiktok_kalodata_creators_updated_at").on(t.updatedAt)],
);

export const kayCampaigns = pgTable(
  "campaigns",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    brandId: uuid("brand_id").notNull().references(() => brands.id, { onDelete: "cascade" }),
    agencyId: uuid("agency_id"),
    createdBy: uuid("created_by"),
    name: text("name").notNull(),
    stage: text("stage").notNull().default("draft"),
    status: text("status").notNull().default("active"),
    createdAt: stamp("created_at").notNull().defaultNow(),
    updatedAt: stamp("updated_at").notNull().defaultNow(),
    playbook: text("playbook").notNull().default("product_seeding"),
    callSchedulingUrl: text("call_scheduling_url"),
    firstTouchTemplate: jsonb("first_touch_template"),
    /** The agreements a creator must okay before this campaign opens for them. */
    agreements: jsonb("agreements").$type<CampaignAgreement[]>().notNull().default([]),
    /** The agent writes drafts for this campaign. A person approves every one of them. */
    agentOn: boolean("agent_on").notNull().default(true),
  },
  (t) => [index("campaigns_brand").on(t.brandId), index("campaigns_stage").on(t.stage), index("campaigns_status").on(t.status)],
);

/** The agreements a creator okayed for one campaign, as they stood that day. This is what registers them. */
export const campaignAgreementSignatures = pgTable(
  "campaign_agreement_signatures",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    campaignId: uuid("campaign_id").notNull().references(() => kayCampaigns.id, { onDelete: "cascade" }),
    creatorId: uuid("creator_id").notNull().references(() => creators.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    ip: text("ip"),
    items: jsonb("items").$type<CampaignAgreement[]>().notNull(),
    signedAt: tz("signed_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("campaign_agreement_signatures_one").on(t.campaignId, t.creatorId)],
);

export const kayCampaignBriefs = pgTable("campaign_briefs", {
  id: uuid("id").primaryKey().defaultRandom(),
  campaignId: uuid("campaign_id").notNull().unique().references(() => kayCampaigns.id, { onDelete: "cascade" }),
  objective: text("objective"),
  targetAudience: jsonb("target_audience"),
  productInfo: jsonb("product_info"),
  contentGuidelines: text("content_guidelines"),
  timeline: jsonb("timeline"),
  budget: dec("budget", 14, 2),
  platformRequirements: jsonb("platform_requirements"),
  deliverables: jsonb("deliverables"),
  ready: boolean("ready").notNull().default(false),
  createdAt: stamp("created_at").notNull().defaultNow(),
  updatedAt: stamp("updated_at").notNull().defaultNow(),
  postingRequirements: jsonb("posting_requirements"),
  usageRights: jsonb("usage_rights"),
  compensation: jsonb("compensation"),
  intake: jsonb("intake"),
  proposal: jsonb("proposal"),
  /** Kaviar Creative Studio brief this campaign runs, when one was assigned. */
  studioBriefId: uuid("studio_brief_id").references(() => creatorBriefs.id, { onDelete: "set null" }),
});

export const campaignForms = pgTable("campaign_forms", {
  id: uuid("id").primaryKey().defaultRandom(),
  campaignId: uuid("campaign_id").notNull().unique().references(() => kayCampaigns.id, { onDelete: "cascade" }),
  token: text("token").notNull().unique(),
  title: text("title"),
  compensation: jsonb("compensation"),
  requirements: jsonb("requirements"),
  fields: jsonb("fields"),
  active: boolean("active").notNull().default(true),
  listed: boolean("listed").notNull().default(false), // shown on the public creators page, where anyone may apply
  sentAt: stamp("sent_at"),
  createdAt: stamp("created_at").notNull().defaultNow(),
  updatedAt: stamp("updated_at").notNull().defaultNow(),
  copy: jsonb("copy"),
  products: jsonb("products"),
  inviteSecret: text("invite_secret"),
});

export const campaignInfluencers = pgTable(
  "campaign_influencers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    campaignId: uuid("campaign_id").notNull().references(() => kayCampaigns.id, { onDelete: "cascade" }),
    influencerId: uuid("influencer_id").notNull().references(() => influencers.id, { onDelete: "cascade" }),
    matchScore: dec("match_score", 5, 2),
    stage: text("stage").notNull().default("sourced"),
    approvalStatus: text("approval_status").notNull().default("pending"),
    contactStatus: text("contact_status").notNull().default("not_contacted"),
    lastContactedAt: stamp("last_contacted_at"),
    applicationData: jsonb("application_data"),
    appliedAt: stamp("applied_at"),
    createdAt: stamp("created_at").notNull().defaultNow(),
    updatedAt: stamp("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("campaign_influencers_one").on(t.campaignId, t.influencerId), index("campaign_influencers_campaign").on(t.campaignId), index("campaign_influencers_stage").on(t.stage)],
);

export const campaignInfluencerDeals = pgTable(
  "campaign_influencer_deals",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    campaignInfluencerId: uuid("campaign_influencer_id").notNull().unique().references(() => campaignInfluencers.id, { onDelete: "cascade" }),
    agreementStatus: text("agreement_status").notNull().default("none"),
    offeredCompensation: jsonb("offered_compensation"),
    negotiatedCompensation: jsonb("negotiated_compensation"),
    formUrl: text("form_url"),
    formToken: text("form_token").unique(),
    formSentAt: stamp("form_sent_at"),
    formCompletedAt: stamp("form_completed_at"),
    timelineOk: boolean("timeline_ok"),
    timelineNote: text("timeline_note"),
    metadata: jsonb("metadata"),
    createdAt: stamp("created_at").notNull().defaultNow(),
    updatedAt: stamp("updated_at").notNull().defaultNow(),
  },
  (t) => [index("campaign_influencer_deals_status").on(t.agreementStatus)],
);

export const shipments = pgTable(
  "shipments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    campaignInfluencerId: uuid("campaign_influencer_id").notNull().unique().references(() => campaignInfluencers.id, { onDelete: "cascade" }),
    carrier: text("carrier"),
    trackingNumber: text("tracking_number"),
    address: jsonb("address"),
    addressStatus: text("address_status").notNull().default("unverified"),
    deliveryStatus: text("delivery_status").notNull().default("pending"),
    shippedAt: stamp("shipped_at"),
    deliveredAt: stamp("delivered_at"),
    createdAt: stamp("created_at").notNull().defaultNow(),
    updatedAt: stamp("updated_at").notNull().defaultNow(),
    product: text("product"),
  },
  (t) => [index("shipments_delivery").on(t.deliveryStatus)],
);

export const contentPosts = pgTable(
  "content_posts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    campaignInfluencerId: uuid("campaign_influencer_id").notNull().references(() => campaignInfluencers.id, { onDelete: "cascade" }),
    platform: text("platform").notNull(),
    deadline: date("deadline"),
    status: text("status").notNull().default("pending"),
    postUrl: text("post_url"),
    engagementSnapshot: jsonb("engagement_snapshot"),
    rightsCleared: boolean("rights_cleared").notNull().default(false),
    storageAssetKey: text("storage_asset_key"),
    createdAt: stamp("created_at").notNull().defaultNow(),
    updatedAt: stamp("updated_at").notNull().defaultNow(),
  },
  (t) => [index("content_posts_influencer").on(t.campaignInfluencerId)],
);

export const creatorScores = pgTable(
  "creator_scores",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    campaignInfluencerId: uuid("campaign_influencer_id").notNull().references(() => campaignInfluencers.id, { onDelete: "cascade" }),
    productId: text("product_id").notNull().default(""),
    modelVersion: text("model_version").notNull(),
    winProbability: dec("win_probability", 6, 4),
    expectedContribution: dec("expected_contribution", 12, 2),
    band: text("band"),
    reason: text("reason").notNull().default(""),
    status: text("status").notNull().default("ready"),
    computedAt: stamp("computed_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("creator_scores_product").on(t.campaignInfluencerId, t.productId), index("creator_scores_influencer").on(t.campaignInfluencerId)],
);

export const creatorPayments = pgTable(
  "creator_payments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    campaignInfluencerId: uuid("campaign_influencer_id").notNull().unique().references(() => campaignInfluencers.id, { onDelete: "cascade" }),
    amount: dec("amount", 12, 2).notNull().default(0),
    status: text("status").notNull().default("not_due"),
    paidAt: stamp("paid_at"),
    createdAt: stamp("created_at").notNull().defaultNow(),
    updatedAt: stamp("updated_at").notNull().defaultNow(),
    currency: text("currency").notNull().default("USD"),
  },
  (t) => [index("creator_payments_status").on(t.status)],
);

export const creatorContracts = pgTable(
  "creator_contracts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    campaignInfluencerId: uuid("campaign_influencer_id").references(() => campaignInfluencers.id, { onDelete: "cascade" }),
    campaignId: uuid("campaign_id").notNull().references(() => kayCampaigns.id, { onDelete: "cascade" }),
    version: integer("version").notNull().default(1),
    play: text("play"),
    terms: jsonb("terms").notNull(),
    compensation: jsonb("compensation"),
    termsHash: text("terms_hash").notNull(),
    signerIp: text("signer_ip"),
    signerUserAgent: text("signer_user_agent"),
    signedAt: stamp("signed_at").notNull().defaultNow(),
    createdAt: stamp("created_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("creator_contracts_version").on(t.campaignInfluencerId, t.version), index("creator_contracts_campaign").on(t.campaignId)],
);

export const creatorSubscriptions = pgTable(
  "creator_subscriptions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    brandId: uuid("brand_id").notNull().references(() => brands.id, { onDelete: "cascade" }),
    identity: text("identity").notNull(),
    campaignId: uuid("campaign_id"),
    handle: text("handle"),
    platform: text("platform").notNull().default("unknown"),
    fullName: text("full_name"),
    email: text("email"),
    phone: text("phone"),
    active: boolean("active").notNull().default(true),
    createdAt: stamp("created_at").notNull().defaultNow(),
    updatedAt: stamp("updated_at").notNull().defaultNow(),
    token: text("token").unique(),
  },
  (t) => [uniqueIndex("creator_subscriptions_identity").on(t.brandId, t.identity), index("creator_subscriptions_active").on(t.brandId, t.active)],
);

/** A public open of a signup form. Only the token is stored. */
export const formViews = pgTable(
  "form_views",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    kind: text("kind").notNull().default("shared"),
    token: text("token").notNull(),
    createdAt: tz("created_at").notNull().defaultNow(),
  },
  (t) => [index("form_views_token").on(t.token)],
);

export const campaignFormSubmissions = pgTable(
  "campaign_form_submissions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    campaignFormId: uuid("campaign_form_id").notNull().references(() => campaignForms.id, { onDelete: "cascade" }),
    campaignId: uuid("campaign_id").notNull().references(() => kayCampaigns.id, { onDelete: "cascade" }),
    campaignInfluencerId: uuid("campaign_influencer_id"),
    fullName: text("full_name"),
    email: text("email"),
    phone: text("phone"),
    handle: text("handle"),
    platform: text("platform"),
    paymentDetails: jsonb("payment_details"),
    address: jsonb("address"),
    timelineOk: boolean("timeline_ok"),
    timelineNote: text("timeline_note"),
    compensationSnapshot: jsonb("compensation_snapshot"),
    agreed: boolean("agreed").notNull().default(false),
    submittedAt: stamp("submitted_at").notNull().defaultNow(),
    futureCampaigns: boolean("future_campaigns").notNull().default(false),
    channels: jsonb("channels"),
    via: text("via").notNull().default("open"),
  },
  (t) => [index("campaign_form_submissions_form").on(t.campaignFormId), index("campaign_form_submissions_campaign").on(t.campaignId)],
);

/** A Gmail address in the shared outreach pool. It belongs to no brand until it is assigned. */
export const emailConnections = pgTable(
  "email_connections",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    provider: text("provider").notNull().default("google"),
    email: text("email").notNull(),
    accessToken: text("access_token").notNull(),
    refreshToken: text("refresh_token"),
    expiresAt: tz("expires_at"),
    scope: text("scope"),
    oauthClientId: text("oauth_client_id"),
    status: text("status").notNull().default("connected"), // connected | error | revoked
    gmailHistoryId: text("gmail_history_id"),
    gmailWatchExpiresAt: tz("gmail_watch_expires_at"),
    lastSentAt: tz("last_sent_at"),
    lastPushAt: tz("last_push_at"),
    lastWatchOkAt: tz("last_watch_ok_at"),
    lastWatchError: text("last_watch_error"),
    lastTokenError: text("last_token_error"),
    connectedBy: uuid("connected_by").references(() => members.id, { onDelete: "set null" }),
    createdAt: tz("created_at").notNull().defaultNow(),
    updatedAt: tz("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("email_connections_email").on(t.email), index("email_connections_status").on(t.status)],
);

/** Which pool address a brand may send from. One address can be assigned to several brands. */
export const brandOutreachMailboxes = pgTable(
  "brand_outreach_mailboxes",
  {
    brandId: uuid("brand_id").notNull().references(() => brands.id, { onDelete: "cascade" }),
    emailConnectionId: uuid("email_connection_id").notNull().references(() => emailConnections.id, { onDelete: "cascade" }),
    createdAt: tz("created_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.brandId, t.emailConnectionId] }), index("brand_outreach_mailboxes_connection").on(t.emailConnectionId)],
);

/** One creator address stays on the mailbox that first wrote them, for every later campaign. */
export const creatorOutreachMailboxes = pgTable(
  "creator_outreach_mailboxes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    brandId: uuid("brand_id").notNull().references(() => brands.id, { onDelete: "cascade" }),
    creatorEmail: text("creator_email").notNull(),
    influencerId: uuid("influencer_id").references(() => influencers.id, { onDelete: "set null" }),
    emailConnectionId: uuid("email_connection_id").notNull().references(() => emailConnections.id, { onDelete: "cascade" }),
    assignedAt: tz("assigned_at").notNull().defaultNow(),
    lastSentAt: tz("last_sent_at"),
  },
  (t) => [uniqueIndex("creator_outreach_mailboxes_email").on(t.brandId, t.creatorEmail), index("creator_outreach_mailboxes_connection").on(t.emailConnectionId)],
);

/** A message waiting to leave, or one that already did. The worker sends `queued` rows. */
export const outreachDrafts = pgTable(
  "outreach_drafts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    campaignId: uuid("campaign_id").notNull().references(() => kayCampaigns.id, { onDelete: "cascade" }),
    campaignInfluencerId: uuid("campaign_influencer_id").notNull().references(() => campaignInfluencers.id, { onDelete: "cascade" }),
    intent: text("intent").notNull().default("first_touch"), // first_touch | reply
    threadMode: text("thread_mode").notNull().default("reply"), // new | reply
    subject: text("subject").notNull(),
    body: text("body").notNull(),
    uiGroup: text("ui_group").notNull().default("general"), // first_touch | negotiate | form | address | timeline | close | general
    objective: text("objective"),
    focusKeys: text("focus_keys").array().notNull().default([]),
    priority: integer("priority").notNull().default(3),
    proposedDealPatch: jsonb("proposed_deal_patch"),
    status: text("status").notNull().default("queued"), // pending_approval | queued | sent | failed | cancelled
    approvedBy: uuid("approved_by").references(() => members.id, { onDelete: "set null" }),
    approvedAt: tz("approved_at"),
    sentAt: tz("sent_at"),
    gmailMessageId: text("gmail_message_id"),
    createdAt: tz("created_at").notNull().defaultNow(),
    updatedAt: tz("updated_at").notNull().defaultNow(),
  },
  (t) => [index("outreach_drafts_campaign").on(t.campaignId, t.status), index("outreach_drafts_creator").on(t.campaignInfluencerId), index("outreach_drafts_group").on(t.campaignId, t.uiGroup, t.priority)],
);

/** A nudge owed later. follow_up is cancelled, never turned into a chase email. */
export const creatorReminders = pgTable(
  "creator_reminders",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    campaignId: uuid("campaign_id").notNull().references(() => kayCampaigns.id, { onDelete: "cascade" }),
    campaignInfluencerId: uuid("campaign_influencer_id").notNull().references(() => campaignInfluencers.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(), // follow_up | content_overdue | address | post_pending
    dueAt: tz("due_at").notNull(),
    status: text("status").notNull().default("scheduled"), // scheduled | fired | cancelled
    note: text("note"),
    createdBy: text("created_by").notNull().default("tick"),
    firedAt: tz("fired_at"),
    createdAt: tz("created_at").notNull().defaultNow(),
    updatedAt: tz("updated_at").notNull().defaultNow(),
  },
  (t) => [index("creator_reminders_due").on(t.campaignId, t.status, t.dueAt), index("creator_reminders_creator").on(t.campaignInfluencerId)],
);

/** When an approved draft may call Gmail. First touches wait on the brand's pace. Replies do not. */
export const outreachSendJobs = pgTable(
  "outreach_send_jobs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    draftId: uuid("draft_id").notNull().unique().references(() => outreachDrafts.id, { onDelete: "cascade" }),
    campaignId: uuid("campaign_id").notNull().references(() => kayCampaigns.id, { onDelete: "cascade" }),
    brandId: uuid("brand_id").notNull().references(() => brands.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(), // first_touch | reply
    status: text("status").notNull().default("queued"), // queued | sending | sent | failed | cancelled
    availableAt: tz("available_at").notNull().defaultNow(),
    deferReason: text("defer_reason"), // brand_quota | mailbox_quota | mailbox_cooldown | creator_cooldown | gmail_rate_limit
    attempts: integer("attempts").notNull().default(0),
    lastError: text("last_error"),
    createdAt: tz("created_at").notNull().defaultNow(),
    updatedAt: tz("updated_at").notNull().defaultNow(),
  },
  (t) => [index("outreach_send_jobs_due").on(t.kind, t.status, t.availableAt), index("outreach_send_jobs_brand").on(t.brandId, t.kind, t.status)],
);

/** The Gmail conversation for one person on one campaign. Later mail leaves from the same address. */
export const emailThreads = pgTable(
  "email_threads",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    campaignInfluencerId: uuid("campaign_influencer_id").notNull().unique().references(() => campaignInfluencers.id, { onDelete: "cascade" }),
    gmailThreadId: text("gmail_thread_id"),
    emailConnectionId: uuid("email_connection_id").references(() => emailConnections.id, { onDelete: "set null" }),
    lastCheckedAt: tz("last_checked_at"),
    lastMessageAt: tz("last_message_at"),
    status: text("status").notNull().default("active"),
    createdAt: tz("created_at").notNull().defaultNow(),
  },
  (t) => [index("email_threads_connection").on(t.emailConnectionId)],
);

export const emailMessages = pgTable(
  "email_messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    threadId: uuid("thread_id").notNull().references(() => emailThreads.id, { onDelete: "cascade" }),
    direction: text("direction").notNull(), // outbound | inbound
    intent: text("intent"), // first_touch | reply, outbound only
    gmailMessageId: text("gmail_message_id").unique(),
    rfcMessageId: text("rfc_message_id"),
    fromAddr: text("from_addr"),
    toAddr: text("to_addr"),
    subject: text("subject"),
    bodyText: text("body_text").notNull(),
    emailConnectionId: uuid("email_connection_id").references(() => emailConnections.id, { onDelete: "set null" }),
    receivedAt: tz("received_at").notNull().defaultNow(),
    createdAt: tz("created_at").notNull().defaultNow(),
  },
  (t) => [index("email_messages_thread").on(t.threadId), index("email_messages_connection").on(t.emailConnectionId, t.receivedAt)],
);

/** A Gmail push waiting to be read. The cron pulls history for `mailbox_connection_id`. */
export const outreachInboundJobs = pgTable(
  "outreach_inbound_jobs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    mailboxConnectionId: uuid("mailbox_connection_id").references(() => emailConnections.id, { onDelete: "cascade" }),
    historyId: text("history_id"),
    kind: text("kind").notNull().default("sync"),
    status: text("status").notNull().default("queued"), // queued | running | done | failed
    dedupeKey: text("dedupe_key").notNull().unique(),
    lastError: text("last_error"),
    createdAt: tz("created_at").notNull().defaultNow(),
    updatedAt: tz("updated_at").notNull().defaultNow(),
  },
  (t) => [index("outreach_inbound_jobs_status").on(t.status, t.createdAt)],
);

/** One step one creator reached, once. The launch check counts these; `dedupe_key` is what makes a repeat harmless. */
export const creatorEvents = pgTable(
  "creator_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    campaignId: uuid("campaign_id").references(() => kayCampaigns.id, { onDelete: "cascade" }),
    campaignInfluencerId: uuid("campaign_influencer_id").references(() => campaignInfluencers.id, { onDelete: "cascade" }),
    creatorId: uuid("creator_id").references(() => creators.id, { onDelete: "cascade" }),
    kind: text("kind").$type<CreatorEventKind>().notNull(),
    dedupeKey: text("dedupe_key").notNull(),
    meta: jsonb("meta").$type<Record<string, unknown>>().notNull().default({}),
    at: tz("at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("creator_events_dedupe").on(t.dedupeKey), index("creator_events_campaign").on(t.campaignId, t.kind), index("creator_events_person").on(t.campaignInfluencerId), index("creator_events_creator").on(t.creatorId)],
);

/** Addresses that never get outreach again: they asked us to stop, reported us, or the address does not exist. */
export const emailOptouts = pgTable("email_optouts", {
  email: text("email").primaryKey(), // lower case
  reason: text("reason").$type<"unsubscribed" | "bounced" | "complained">().notNull(),
  source: text("source").notNull(), // reply | link | bounce | provider
  createdAt: tz("created_at").notNull().defaultNow(),
});

/** One cron or local drain of the mail worker. A missed run is a row that never finished. */
export const mailRuns = pgTable(
  "mail_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    kind: text("kind").notNull(), // mail | mail_watch
    trigger: text("trigger").notNull(), // cron | local
    status: text("status").notNull().default("running"), // running | success | error
    detail: jsonb("detail").$type<Record<string, number>>().notNull().default({}),
    error: text("error"),
    startedAt: tz("started_at").notNull().defaultNow(),
    finishedAt: tz("finished_at"),
  },
  (t) => [index("mail_runs_kind_started").on(t.kind, t.startedAt)],
);

/** One outreach step. Tokens and message bodies are never stored here. */
export const mailEvents = pgTable(
  "mail_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    at: tz("at").notNull().defaultNow(),
    step: text("step").notNull(),
    ok: boolean("ok").notNull(),
    mailboxId: uuid("mailbox_id"),
    brandId: uuid("brand_id"),
    campaignInfluencerId: uuid("campaign_influencer_id"),
    jobId: uuid("job_id"),
    httpStatus: integer("http_status"),
    detail: text("detail"),
  },
  (t) => [index("mail_events_at").on(t.at), index("mail_events_step").on(t.step), index("mail_events_mailbox").on(t.mailboxId), index("mail_events_ci").on(t.campaignInfluencerId)],
);

/** One unattended Hermes turn waiting to run. The agent-tick cron drains these. A person still approves every draft. */
export const agentTicks = pgTable(
  "agent_ticks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    campaignId: uuid("campaign_id").notNull().references(() => kayCampaigns.id, { onDelete: "cascade" }),
    trigger: text("trigger").notNull(), // reply | schedule | delivered | overdue
    note: text("note"),
    status: text("status").notNull().default("queued"), // queued | running | done | skipped | failed
    detail: text("detail"),
    createdAt: tz("created_at").notNull().defaultNow(),
    updatedAt: tz("updated_at").notNull().defaultNow(),
  },
  (t) => [index("agent_ticks_status").on(t.status, t.createdAt), index("agent_ticks_campaign").on(t.campaignId, t.trigger, t.status)],
);

/** Hermes agent chat. The Python process owns the rows; the app only stores them. */
export const gatewaySessions = pgTable(
  "gateway_sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sessionKey: text("session_key").notNull().unique(),
    sessionId: text("session_id").notNull(),
    platform: text("platform").notNull().default("slack"),
    chatType: text("chat_type").notNull(),
    chatId: text("chat_id").notNull(),
    threadId: text("thread_id"),
    userId: text("user_id"),
    campaignId: uuid("campaign_id").references(() => kayCampaigns.id, { onDelete: "set null" }),
    status: text("status").notNull().default("active"),
    createdAt: tz("created_at").notNull().defaultNow(),
    updatedAt: tz("updated_at").notNull().defaultNow(),
  },
  (t) => [index("gateway_sessions_session").on(t.sessionId), index("gateway_sessions_campaign").on(t.campaignId), index("gateway_sessions_status").on(t.status)],
);

export const gatewayMessages = pgTable(
  "gateway_messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sessionId: text("session_id").notNull(),
    role: text("role").notNull(),
    content: text("content").notNull(),
    slackMessageTs: text("slack_message_ts"),
    createdAt: tz("created_at").notNull().defaultNow(),
  },
  (t) => [index("gateway_messages_session").on(t.sessionId), index("gateway_messages_created").on(t.createdAt)],
);

export const gatewayMemory = pgTable(
  "gateway_memory",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sessionKey: text("session_key").notNull(),
    namespace: text("namespace").notNull(),
    key: text("key").notNull(),
    value: text("value").notNull(),
    createdAt: tz("created_at").notNull().defaultNow(),
    updatedAt: tz("updated_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("gateway_memory_key").on(t.sessionKey, t.namespace, t.key), index("gateway_memory_session").on(t.sessionKey, t.namespace)],
);

// ---------------------------------------------------------------- TikTok ingest (crawl, Kalodata, TikHub)
export const tiktokAccounts = pgTable(
  "tiktok_accounts",
  {
    username: text("username").primaryKey().notNull(),
    name: text("name").notNull().default(''),
    bio: text("bio").notNull().default(''),
    email: text("email"),
    followers: integer("followers").notNull().default(0),
    following: integer("following"),
    hearts: bigint("hearts", { mode: "number" }).notNull().default(0),
    videos: integer("videos").notNull().default(0),
    diggs: bigint("diggs", { mode: "number" }).notNull().default(0),
    friends: integer("friends").notNull().default(0),
    verified: boolean("verified").notNull().default(false),
    ttSeller: boolean("tt_seller").notNull().default(false),
    private: boolean("private").notNull().default(false),
    secUid: text("sec_uid"),
    isUgc: boolean("is_ugc").notNull().default(false),
    isBeauty: boolean("is_beauty").notNull().default(false),
    city: text("city"),
    metro: text("metro"),
    topics: jsonb("topics").$type<string[]>().notNull().default([]),
    foundViaSeed: text("found_via_seed"),
    foundViaPage: integer("found_via_page"),
    expandedAt: tz("expanded_at"),
    firstSeenAt: tz("first_seen_at").notNull().defaultNow(),
    updatedAt: tz("updated_at").notNull().defaultNow(),
    avatarUrl: text("avatar_url"),
    bioLink: text("bio_link"),
    heartsPerVideo: doublePrecision("hearts_per_video"),
    engagementRate: doublePrecision("engagement_rate"),
    bioEnrichedAt: tz("bio_enriched_at"),
    region: text("region"),
    isBeautyBusiness: boolean("is_beauty_business").notNull().default(false),
    shopGmvAmount: numeric("shop_gmv_amount", { precision: 14, scale: 2 }),
    shopGmvCurrency: text("shop_gmv_currency"),
    shopGmvRange: text("shop_gmv_range"),
    shopGmvRegion: text("shop_gmv_region"),
    shopGmvCheckedAt: stamp("shop_gmv_checked_at"),
  },
  (t) => [index("tiktok_accounts_candidate_idx").on(t.expandedAt, t.metro, t.isUgc, t.isBeauty), index("tiktok_accounts_email_followers_idx").on(t.followers.desc(), t.username).where(sql`email IS NOT NULL AND btrim(email) <> ''`), index("tiktok_accounts_updated_at").on(t.updatedAt)],
);

export const tiktokCrawlRuns = pgTable(
  "tiktok_crawl_runs",
  {
    id: text("id").primaryKey().notNull(),
    goal: text("goal").notNull().default(''),
    maxRequests: integer("max_requests").notNull().default(0),
    requestsUsed: integer("requests_used").notNull().default(0),
    seedsExpanded: integer("seeds_expanded").notNull().default(0),
    status: text("status").notNull().default('running'),
    exitReason: text("exit_reason"),
    note: text("note"),
    startedAt: tz("started_at").notNull().defaultNow(),
    updatedAt: tz("updated_at").notNull().defaultNow(),
  },
);

export const tiktokFollowEdges = pgTable(
  "tiktok_follow_edges",
  {
    seed: text("seed").notNull(),
    followed: text("followed").notNull(),
    pageIndex: integer("page_index").notNull().default(0),
    createdAt: tz("created_at").notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.seed, t.followed] }),
    index("tiktok_follow_edges_followed_idx").on(t.followed),
  ],
);

export const tiktokKalodataCreatorCategories = pgTable(
  "tiktok_kalodata_creator_categories",
  {
    creatorId: text("creator_id").notNull(),
    categoryId: text("category_id").notNull(),
    categoryName: text("category_name").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.creatorId, t.categoryId] }),
    index("tiktok_kalodata_creator_categories_category_idx").on(t.categoryId),
  ],
);

export const tiktokKalodataCreatorForecasts = pgTable(
  "tiktok_kalodata_creator_forecasts",
  {
    creatorId: text("creator_id").primaryKey().notNull(),
    modelVersion: text("model_version").notNull(),
    revenue: numeric("revenue", { precision: 14, scale: 2 }),
    revenueBucket: text("revenue_bucket").notNull(),
    followers: integer("followers"),
    revenueGrowthRate: numeric("revenue_growth_rate", { precision: 12, scale: 4 }),
    level: integer("level").notNull(),
    replyPi: numeric("reply_pi", { precision: 8, scale: 6 }).notNull(),
    weibullK: numeric("weibull_k", { precision: 8, scale: 4 }).notNull(),
    weibullLambdaDays: numeric("weibull_lambda_days", { precision: 8, scale: 4 }).notNull(),
    reply1D: numeric("reply_1d", { precision: 8, scale: 6 }).notNull(),
    reply7D: numeric("reply_7d", { precision: 8, scale: 6 }).notNull(),
    reply28D: numeric("reply_28d", { precision: 8, scale: 6 }).notNull(),
    flatFeeExpected: numeric("flat_fee_expected", { precision: 12, scale: 2 }),
    flatFeeBasis: text("flat_fee_basis").notNull().default(''),
    postProbability: numeric("post_probability", { precision: 8, scale: 6 }),
    expectedViews: numeric("expected_views", { precision: 14, scale: 2 }),
    expectedGmv: numeric("expected_gmv", { precision: 14, scale: 2 }),
    expectedCost: numeric("expected_cost", { precision: 12, scale: 2 }),
    computedAt: stamp("computed_at").notNull().defaultNow(),
    flatFeeP25: numeric("flat_fee_p25", { precision: 12, scale: 2 }),
    flatFeeP75: numeric("flat_fee_p75", { precision: 12, scale: 2 }),
    adSpendPerGmv: numeric("ad_spend_per_gmv", { precision: 8, scale: 4 }),
  },
  (t) => [
    index("tiktok_kalodata_creator_forecasts_bucket_idx").on(t.revenueBucket),
    index("tiktok_kalodata_creator_forecasts_reply_7d_idx").on(t.reply7D),
  ],
);

export const tiktokKalodataCreatorProducts = pgTable(
  "tiktok_kalodata_creator_products",
  {
    creatorId: text("creator_id").notNull(),
    productId: text("product_id").notNull(),
    productName: text("product_name").notNull().default(''),
    revenue: numeric("revenue", { precision: 14, scale: 2 }),
    salesVolume: bigint("sales_volume", { mode: "number" }),
    unitPrice: numeric("unit_price", { precision: 12, scale: 2 }),
    commissionRate: numeric("commission_rate", { precision: 8, scale: 4 }),
    revenueGrowthRate: numeric("revenue_growth_rate", { precision: 12, scale: 4 }),
    videoRevenue: numeric("video_revenue", { precision: 14, scale: 2 }),
    liveRevenue: numeric("live_revenue", { precision: 14, scale: 2 }),
    showcaseRevenue: numeric("showcase_revenue", { precision: 14, scale: 2 }),
    launchDate: text("launch_date").notNull().default(''),
    sellerId: text("seller_id").notNull().default(''),
    rank: jsonb("rank"),
    pulledAt: stamp("pulled_at").notNull().defaultNow(),
    sellerName: text("seller_name").notNull().default(''),
    skuCount: integer("sku_count"),
    priCategory: text("pri_category").notNull().default(''),
    secCategory: text("sec_category").notNull().default(''),
    terCategory: text("ter_category").notNull().default(''),
  },
  (t) => [
    primaryKey({ columns: [t.creatorId, t.productId] }),
    index("tiktok_kalodata_creator_products_product_idx").on(t.productId),
  ],
);

export const tiktokKalodataListPages = pgTable(
  "tiktok_kalodata_list_pages",
  {
    dateRange: text("date_range").primaryKey().notNull(),
    lastPage: integer("last_page").notNull().default(0),
    done: boolean("done").notNull().default(false),
    updatedAt: stamp("updated_at").notNull().defaultNow(),
  },
);

export const tiktokKalodataProductPulls = pgTable(
  "tiktok_kalodata_product_pulls",
  {
    creatorId: text("creator_id").primaryKey().notNull(),
    username: text("username").notNull().default(''),
    productCount: integer("product_count").notNull().default(0),
    pulledAt: stamp("pulled_at").notNull().defaultNow(),
  },
);

export const tiktokKalodataStats = pgTable(
  "tiktok_kalodata_stats",
  {
    creatorId: text("creator_id").notNull(),
    categoryId: text("category_id").notNull(),
    dateRange: text("date_range").notNull().default('last30Day'),
    username: text("username").notNull(),
    categoryQuery: text("category_query").notNull().default(''),
    level: integer("level").notNull().default(0),
    followersBand: text("followers_band").notNull().default(''),
    currency: text("currency").notNull().default('USD'),
    revenue: numeric("revenue", { precision: 14, scale: 2 }),
    revenueGrowthRate: numeric("revenue_growth_rate", { precision: 12, scale: 4 }),
    contentViews: bigint("content_views", { mode: "number" }),
    salesVolume: bigint("sales_volume", { mode: "number" }),
    videoRevenue: numeric("video_revenue", { precision: 14, scale: 2 }),
    liveRevenue: numeric("live_revenue", { precision: 14, scale: 2 }),
    pulledAt: stamp("pulled_at").notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.creatorId, t.categoryId, t.dateRange] }),
    index("tiktok_kalodata_stats_username_idx").on(t.username),
  ],
);

export const tiktokKalodataVideoEnrich = pgTable(
  "tiktok_kalodata_video_enrich",
  {
    videoId: text("video_id").primaryKey().notNull(),
    creatorId: text("creator_id").notNull(),
    handle: text("handle").notNull().default(''),
    level: integer("level").notNull(),
    revenue: numeric("revenue", { precision: 14, scale: 2 }).notNull(),
    rank: integer("rank").notNull(),
    views: bigint("views", { mode: "number" }),
    title: text("title").notNull().default(''),
    publishDate: text("publish_date").notNull().default(''),
    builtAt: stamp("built_at").notNull().defaultNow(),
  },
  (t) => [
    index("tiktok_kalodata_video_enrich_creator_idx").on(t.creatorId),
    index("tiktok_kalodata_video_enrich_level_idx").on(t.level),
  ],
);

export const tiktokKalodataVideoOnes = pgTable(
  "tiktok_kalodata_video_ones",
  {
    videoId: text("video_id").notNull(),
    creatorId: text("creator_id").notNull(),
    productId: text("product_id").notNull().default(''),
    found: boolean("found").notNull().default(false),
    caption: text("caption").notNull().default(''),
    postedAt: stamp("posted_at"),
    durationMs: integer("duration_ms"),
    playCount: bigint("play_count", { mode: "number" }),
    diggCount: bigint("digg_count", { mode: "number" }),
    commentCount: bigint("comment_count", { mode: "number" }),
    shareCount: bigint("share_count", { mode: "number" }),
    collectCount: bigint("collect_count", { mode: "number" }),
    productTitle: text("product_title").notNull().default(''),
    sellerId: text("seller_id").notNull().default(''),
    categoryNames: text("category_names").notNull().default(''),
    categoryIds: text("category_ids").notNull().default(''),
    price: numeric("price", { precision: 12, scale: 2 }),
    marketPrice: numeric("market_price", { precision: 12, scale: 2 }),
    currency: text("currency").notNull().default(''),
    reviewNum: integer("review_num"),
    productStatus: integer("product_status"),
    pulledAt: stamp("pulled_at").notNull().defaultNow(),
    parseVersion: integer("parse_version").notNull().default(1),
  },
  (t) => [
    primaryKey({ columns: [t.videoId, t.productId] }),
    index("tiktok_kalodata_video_ones_creator_idx").on(t.creatorId),
    index("tiktok_kalodata_video_ones_parse_version_idx").on(t.parseVersion),
    index("tiktok_kalodata_video_ones_product_idx").on(t.productId),
  ],
);

export const tiktokKalodataVideoProducts = pgTable(
  "tiktok_kalodata_video_products",
  {
    creatorId: text("creator_id").notNull(),
    videoId: text("video_id").notNull(),
    productId: text("product_id").notNull(),
    title: text("title").notNull().default(''),
    sellerId: text("seller_id").notNull().default(''),
    categoryNames: text("category_names").notNull().default(''),
    categoryIds: text("category_ids").notNull().default(''),
    price: numeric("price", { precision: 12, scale: 2 }),
    currency: text("currency").notNull().default(''),
    pulledAt: stamp("pulled_at").notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.creatorId, t.videoId, t.productId] }),
    index("tiktok_kalodata_video_products_creator_idx").on(t.creatorId),
    index("tiktok_kalodata_video_products_video_idx").on(t.videoId),
  ],
);

export const tiktokKalodataVideoPulls = pgTable(
  "tiktok_kalodata_video_pulls",
  {
    creatorId: text("creator_id").primaryKey().notNull(),
    username: text("username").notNull(),
    level: integer("level").notNull(),
    videoCount: integer("video_count").notNull().default(0),
    pulledAt: stamp("pulled_at").notNull().defaultNow(),
    productPages: integer("product_pages"),
    productPulledAt: stamp("product_pulled_at"),
  },
  (t) => [
    index("tiktok_kalodata_video_pulls_level_idx").on(t.level),
  ],
);

export const tiktokKalodataVideos = pgTable(
  "tiktok_kalodata_videos",
  {
    creatorId: text("creator_id").notNull(),
    videoId: text("video_id").notNull(),
    handle: text("handle").notNull().default(''),
    title: text("title").notNull().default(''),
    revenue: numeric("revenue", { precision: 14, scale: 2 }),
    views: bigint("views", { mode: "number" }),
    revenueGrowthRate: numeric("revenue_growth_rate", { precision: 12, scale: 4 }),
    diggCount: bigint("digg_count", { mode: "number" }),
    commentCount: bigint("comment_count", { mode: "number" }),
    shareCount: bigint("share_count", { mode: "number" }),
    ad: integer("ad"),
    adRevenueRatio: numeric("ad_revenue_ratio", { precision: 12, scale: 4 }),
    adViewRatio: numeric("ad_view_ratio", { precision: 12, scale: 4 }),
    adsRoas: numeric("ads_roas", { precision: 12, scale: 4 }),
    aiVideo: integer("ai_video"),
    creatorDebut: text("creator_debut").notNull().default(''),
    publishDate: text("publish_date").notNull().default(''),
    rank: jsonb("rank"),
    pulledAt: stamp("pulled_at").notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.creatorId, t.videoId] }),
    index("tiktok_kalodata_videos_creator_idx").on(t.creatorId),
  ],
);

export const tiktokPageStats = pgTable(
  "tiktok_page_stats",
  {
    seed: text("seed").notNull(),
    pageIndex: integer("page_index").notNull(),
    runId: text("run_id"),
    n: integer("n").notNull().default(0),
    newUnique: integer("new_unique").notNull().default(0),
    ugc: integer("ugc").notNull().default(0),
    beauty: integer("beauty").notNull().default(0),
    email: integer("email").notNull().default(0),
    metro: integer("metro").notNull().default(0),
    createdAt: tz("created_at").notNull().defaultNow(),
    target: integer("target"),
    targetEmail: integer("target_email"),
    newTarget: integer("new_target"),
    us: integer("us"),
  },
  (t) => [
    primaryKey({ columns: [t.seed, t.pageIndex] }),
    index("tiktok_page_stats_page_idx").on(t.pageIndex),
  ],
);

export const tiktokSeeds = pgTable(
  "tiktok_seeds",
  {
    username: text("username").primaryKey().notNull(),
    status: text("status").notNull().default('in_progress'),
    pageId: text("page_id"),
    pagesDone: integer("pages_done").notNull().default(0),
    accountsSeen: integer("accounts_seen").notNull().default(0),
    accountsNew: integer("accounts_new").notNull().default(0),
    runId: text("run_id"),
    note: text("note"),
    startedAt: tz("started_at").notNull().defaultNow(),
    expandedAt: tz("expanded_at"),
  },
  (t) => [
    index("tiktok_seeds_status_idx").on(t.status),
  ],
);

export const tiktokShopProducts = pgTable(
  "tiktok_shop_products",
  {
    productId: text("product_id").primaryKey().notNull(),
    region: text("region").notNull().default('US'),
    found: boolean("found").notNull().default(false),
    title: text("title").notNull().default(''),
    sellerId: text("seller_id").notNull().default(''),
    shopName: text("shop_name").notNull().default(''),
    price: numeric("price", { precision: 12, scale: 2 }),
    originalPrice: numeric("original_price", { precision: 12, scale: 2 }),
    discountRate: numeric("discount_rate", { precision: 6, scale: 4 }),
    currency: text("currency").notNull().default(''),
    soldCount: bigint("sold_count", { mode: "number" }),
    reviewCount: bigint("review_count", { mode: "number" }),
    productRating: numeric("product_rating", { precision: 4, scale: 2 }),
    shopRating: numeric("shop_rating", { precision: 4, scale: 2 }),
    shopSoldCount: bigint("shop_sold_count", { mode: "number" }),
    shopProductCount: integer("shop_product_count"),
    shopFollowers: bigint("shop_followers", { mode: "number" }),
    stock: bigint("stock", { mode: "number" }),
    skuCount: integer("sku_count"),
    minSkuPrice: numeric("min_sku_price", { precision: 12, scale: 2 }),
    maxSkuPrice: numeric("max_sku_price", { precision: 12, scale: 2 }),
    categoryNames: text("category_names").notNull().default(''),
    categoryIds: text("category_ids").notNull().default(''),
    detail: jsonb("detail"),
    pulledAt: stamp("pulled_at").notNull().defaultNow(),
  },
  (t) => [
    index("tiktok_shop_products_seller_idx").on(t.sellerId),
  ],
);

export const tiktokTikhubProfiles = pgTable(
  "tiktok_tikhub_profiles",
  {
    creatorId: text("creator_id").primaryKey().notNull(),
    username: text("username").notNull(),
    nickname: text("nickname").notNull().default(''),
    email: text("email").notNull().default(''),
    bio: text("bio").notNull().default(''),
    bioLink: text("bio_link").notNull().default(''),
    followers: integer("followers"),
    followingCount: integer("following_count"),
    hearts: bigint("hearts", { mode: "number" }),
    videoCount: integer("video_count"),
    verified: boolean("verified").notNull().default(false),
    private: boolean("private").notNull().default(false),
    ttSeller: boolean("tt_seller").notNull().default(false),
    secUid: text("sec_uid").notNull().default(''),
    region: text("region").notNull().default(''),
    pulledAt: stamp("pulled_at").notNull().defaultNow(),
  },
  (t) => [
    index("tiktok_tikhub_profiles_username_idx").on(t.username),
  ],
);

export const tiktokTikhubSample = pgTable(
  "tiktok_tikhub_sample",
  {
    creatorId: text("creator_id").primaryKey().notNull(),
    username: text("username").notNull(),
    level: integer("level").notNull(),
    videosDone: boolean("videos_done").notNull().default(false),
    profileDone: boolean("profile_done").notNull().default(false),
    createdAt: stamp("created_at").notNull().defaultNow(),
    olderDone: boolean("older_done").notNull().default(false),
  },
  (t) => [
    index("tiktok_tikhub_sample_level_idx").on(t.level),
  ],
);

export const tiktokTikhubVideos = pgTable(
  "tiktok_tikhub_videos",
  {
    creatorId: text("creator_id").notNull(),
    videoId: text("video_id").notNull(),
    username: text("username").notNull(),
    postedAt: stamp("posted_at"),
    durationSec: numeric("duration_sec", { precision: 10, scale: 3 }),
    caption: text("caption").notNull().default(''),
    playCount: bigint("play_count", { mode: "number" }),
    diggCount: bigint("digg_count", { mode: "number" }),
    commentCount: bigint("comment_count", { mode: "number" }),
    shareCount: bigint("share_count", { mode: "number" }),
    collectCount: bigint("collect_count", { mode: "number" }),
    isShoppable: boolean("is_shoppable").notNull().default(false),
    productIds: text("product_ids").notNull().default(''),
    productTitles: text("product_titles").notNull().default(''),
    categories: text("categories").notNull().default(''),
    sellerIds: text("seller_ids").notNull().default(''),
    price: numeric("price", { precision: 12, scale: 2 }),
    currency: text("currency").notNull().default(''),
    pulledAt: stamp("pulled_at").notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.creatorId, t.videoId] }),
    index("tiktok_tikhub_videos_username_idx").on(t.username),
  ],
);

/** One recent TikHub post used to describe how a creator shows up on camera. Pinned posts are stored and then left out of the profile counts. */
export const creatorPageVideos = pgTable(
  "creator_page_videos",
  {
    creatorId: text("creator_id").notNull(),
    videoId: text("video_id").notNull(),
    pinned: boolean("pinned").notNull().default(false),
    pageIndex: integer("page_index"),
    postedOn: date("posted_on"),
    plays: bigint("plays", { mode: "number" }).notNull().default(0),
    likes: bigint("likes", { mode: "number" }).notNull().default(0),
    comments: bigint("comments", { mode: "number" }).notNull().default(0),
    shares: bigint("shares", { mode: "number" }).notNull().default(0),
    collects: bigint("collects", { mode: "number" }).notNull().default(0),
    downloads: bigint("downloads", { mode: "number" }).notNull().default(0),
    durationS: integer("duration_s").notNull().default(0),
    aiLabel: integer("ai_label").notNull().default(0),
    createdByAi: boolean("created_by_ai").notNull().default(false),
    aiSource: text("ai_source").notNull().default(""),
    hasShopAnchor: boolean("has_shop_anchor").notNull().default(false),
    onScreenText: boolean("on_screen_text").notNull().default(false),
    caption: text("caption").notNull().default(""),
    hashtags: text("hashtags").array().notNull().default(sql`'{}'::text[]`),
    mentions: text("mentions").array().notNull().default(sql`'{}'::text[]`),
    captionTopics: text("caption_topics").array().notNull().default(sql`'{}'::text[]`),
    subject: text("subject").notNull().default(""),
    framing: text("framing").notNull().default(""),
    setting: text("setting").notNull().default(""),
  },
  (t) => [
    primaryKey({ columns: [t.creatorId, t.videoId] }),
    index("creator_page_videos_creator_idx").on(t.creatorId),
    index("creator_page_videos_caption_topics_idx").using("gin", t.captionTopics),
  ],
);

/** Filter row for one creator, rolled up from the unpinned videos above. Age, ethnicity, and gender stay empty when no face was in the covers. */
export const creatorPageProfiles = pgTable(
  "creator_page_profiles",
  {
    creatorId: text("creator_id").primaryKey(),
    videosSeen: integer("videos_seen").notNull().default(0),
    pinnedSkipped: integer("pinned_skipped").notNull().default(0),
    faceVideos: integer("face_videos").notNull().default(0),
    productOnlyVideos: integer("product_only_videos").notNull().default(0),
    aiLabeled: integer("ai_labeled").notNull().default(0),
    shopAnchors: integer("shop_anchors").notNull().default(0),
    slideshows: integer("slideshows").notNull().default(0),
    minPlays: integer("min_plays").notNull().default(0),
    medianPlays: integer("median_plays").notNull().default(0),
    maxPlays: integer("max_plays").notNull().default(0),
    stdPlays: integer("std_plays").notNull().default(0),
    engagement: dec("engagement", 8, 4).notNull().default(0),
    commentRate: dec("comment_rate", 8, 4).notNull().default(0),
    shareRate: dec("share_rate", 8, 4).notNull().default(0),
    newestPostOn: date("newest_post_on"),
    ageBand: text("age_band").notNull().default(""),
    ethnicity: text("ethnicity").notNull().default(""),
    genderPresentation: text("gender_presentation").notNull().default(""),
    language: text("language").notNull().default(""),
    city: text("city").notNull().default(""),
    metro: text("metro").notNull().default(""),
    region: text("region").notNull().default(""),
    role: text("role").notNull().default(""),
    commercial: text("commercial").notNull().default(""),
    catalog: text("catalog").notNull().default(""),
    category: text("category").notNull().default(""),
    subcategories: text("subcategories").array().notNull().default(sql`'{}'::text[]`),
    tags: text("tags").array().notNull().default(sql`'{}'::text[]`),
    captionTopics: text("caption_topics").array().notNull().default(sql`'{}'::text[]`),
    captionHashtags: text("caption_hashtags").array().notNull().default(sql`'{}'::text[]`),
    keywords: text("keywords").array().notNull().default(sql`'{}'::text[]`),
    looksScore: integer("looks_score"),
    faceFeatures: text("face_features").array().notNull().default(sql`'{}'::text[]`),
    appearance: text("appearance").array().notNull().default(sql`'{}'::text[]`),
    accountKind: text("account_kind").notNull().default(""),
    model: text("model").notNull().default(""),
    pulledAt: timestamp("pulled_at", { precision: 3, mode: "date" }),
    labeledAt: timestamp("labeled_at", { precision: 3, mode: "date" }),
  },
  (t) => [
    index("creator_page_profiles_ethnicity_idx").on(t.ethnicity),
    index("creator_page_profiles_age_idx").on(t.ageBand),
    index("creator_page_profiles_city_idx").on(t.city),
    index("creator_page_profiles_metro_idx").on(t.metro),
    index("creator_page_profiles_region_idx").on(t.region),
    index("creator_page_profiles_role_idx").on(t.role),
    index("creator_page_profiles_tags_idx").using("gin", t.tags),
    index("creator_page_profiles_category_idx").on(t.category),
    index("creator_page_profiles_looks_idx").on(t.looksScore),
    index("creator_page_profiles_account_kind_idx").on(t.accountKind),
    index("creator_page_profiles_caption_topics_idx").using("gin", t.captionTopics),
    index("creator_page_profiles_keywords_idx").using("gin", t.keywords),
    index("creator_page_profiles_pulled_at").on(t.pulledAt),
  ],
);

/** One enrich run started from the crawl page. Progress is updated as each creator finishes. */
export const creatorPageEnrichJobs = pgTable(
  "creator_page_enrich_jobs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    source: text("source").$type<"crawl" | "affiliate">().notNull(),
    status: text("status").$type<"queued" | "running" | "stopping" | "done" | "failed">().notNull().default("queued"),
    emailOnly: boolean("email_only").notNull().default(true),
    enriched: text("enriched").$type<"all" | "yes" | "no">().notNull().default("no"),
    q: text("q").notNull().default(""),
    before: tz("before"),
    limitN: integer("limit_n").notNull().default(20),
    total: integer("total").notNull().default(0),
    done: integer("done").notNull().default(0),
    failed: integer("failed").notNull().default(0),
    currentUsername: text("current_username"),
    lastError: text("last_error"),
    concurrency: integer("concurrency").notNull().default(16),
    createdAt: tz("created_at").notNull().defaultNow(),
    updatedAt: tz("updated_at").notNull().defaultNow(),
  },
  (t) => [index("creator_page_enrich_jobs_status").on(t.status, t.createdAt), index("creator_page_enrich_jobs_updated_at").on(t.updatedAt)],
);

export const creatorPageEnrichClaims = pgTable(
  "creator_page_enrich_claims",
  {
    jobId: uuid("job_id").notNull(),
    creatorId: text("creator_id").notNull(),
    username: text("username").notNull(),
    claimedAt: tz("claimed_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.jobId, t.creatorId] }), uniqueIndex("creator_page_enrich_claims_creator").on(t.creatorId), index("creator_page_enrich_claims_job").on(t.jobId, t.claimedAt)],
);

/** Watermarks for publishing crawl and enrich rows into the app database. */
export const creatorCatalogPublish = pgTable("creator_catalog_publish", {
  tableName: text("table_name").primaryKey(),
  watermark: tz("watermark"),
  publishedAt: tz("published_at").notNull().defaultNow(),
});

/** A US store discovered from Foursquare OS Places, then crawled and classified. Not a brand's live retailer CRM row. */
export const retailerPlaces = pgTable(
  "retailer_places",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    fsqPlaceId: text("fsq_place_id").notNull(),
    name: text("name").notNull(),
    address: text("address"),
    city: text("city"),
    region: text("region"),
    postcode: text("postcode"),
    country: text("country").notNull().default("US"),
    phone: text("phone"),
    website: text("website"),
    domain: text("domain"),
    fsqEmail: text("fsq_email"),
    fsqInstagram: text("fsq_instagram"),
    categoryIds: text("category_ids").array().notNull().default(sql`'{}'::text[]`),
    categoryLabels: text("category_labels").array().notNull().default(sql`'{}'::text[]`),
    segment: text("segment").$type<"beauty" | "maternity">().notNull().default("beauty"),
    priority: integer("priority").notNull().default(9),
    hasWebsite: boolean("has_website").notNull().default(false),
    crawlStatus: text("crawl_status").$type<"pending" | "skipped" | "crawled" | "failed" | "blocked">().notNull().default("pending"),
    emails: text("emails").array().notNull().default(sql`'{}'::text[]`),
    buyerEmails: text("buyer_emails").array().notNull().default(sql`'{}'::text[]`),
    instagram: text("instagram"),
    brands: text("brands").array().notNull().default(sql`'{}'::text[]`),
    productCategories: text("product_categories").array().notNull().default(sql`'{}'::text[]`),
    priceMin: money("price_min"),
    priceMax: money("price_max"),
    carriesKbeauty: boolean("carries_kbeauty"),
    acceptsNewBrands: boolean("accepts_new_brands"),
    matchScore: integer("match_score"),
    llm: jsonb("llm").$type<Record<string, unknown>>(),
    crawlError: text("crawl_error"),
    pagesCrawled: integer("pages_crawled").notNull().default(0),
    crawledAt: tz("crawled_at"),
    classifiedAt: tz("classified_at"),
    createdAt: tz("created_at").notNull().defaultNow(),
    updatedAt: tz("updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("retailer_places_fsq").on(t.fsqPlaceId),
    index("retailer_places_domain").on(t.domain),
    index("retailer_places_segment").on(t.segment, t.priority),
    index("retailer_places_crawl").on(t.crawlStatus, t.priority),
    index("retailer_places_score").on(t.matchScore),
  ],
);

/** One retailer website crawl started from the team Retailers page. */
export const retailerCrawlJobs = pgTable(
  "retailer_crawl_jobs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    status: text("status").$type<"queued" | "running" | "stopping" | "done" | "failed">().notNull().default("queued"),
    limitN: integer("limit_n").notNull().default(20),
    total: integer("total").notNull().default(0),
    done: integer("done").notNull().default(0),
    failed: integer("failed").notNull().default(0),
    currentDomain: text("current_domain"),
    lastError: text("last_error"),
    createdAt: tz("created_at").notNull().defaultNow(),
    updatedAt: tz("updated_at").notNull().defaultNow(),
  },
  (t) => [index("retailer_crawl_jobs_status").on(t.status, t.createdAt)],
);

/** How well a discovered store fits one Kaviar brand. Recomputed when the team picks a brand. */
export const retailerBrandMatches = pgTable(
  "retailer_brand_matches",
  {
    brandId: uuid("brand_id").notNull().references(() => brands.id, { onDelete: "cascade" }),
    placeId: uuid("place_id").notNull().references(() => retailerPlaces.id, { onDelete: "cascade" }),
    score: integer("score").notNull(),
    why: text("why").notNull().default(""),
    updatedAt: tz("updated_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.brandId, t.placeId] }), index("retailer_brand_matches_score").on(t.brandId, t.score)],
);
