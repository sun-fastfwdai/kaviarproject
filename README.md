# Kaviar

Kaviar plans and runs Meta ads for a Shopify brand from that brand's own store. It reads orders, stock, and customers, picks what is worth advertising, builds the ads from competitor ads that kept running and the brand's real product photos, and puts them on Meta paused. Nothing is spent until someone approves the ads and switches the campaign on.

Decisions use the Shopify number. Meta's own attribution is shown beside it.

## Who uses it

The Kaviar team (`owner`, `operator`) works in the console at `/brands`. A brand account (`brand`) never sees that console. It signs in at `/portal/login` and only sees its own brand at `/portal/[slug]`: Today, brand assets, account, and the setup steps (products, costs, voice, materials, socials, goals).

The public site is `/`. **Book a call** saves enquiries to `leads`, which the team works on **Leads**. `/deck` is the pitch deck.

## Console

Each brand opens on **Overview** (last 30 days, connections, positioning, what needs a person).

| Section | Screens |
|---|---|
| Brand | Brand kit, brand assets (logos, decks, photos, video, line sheets) |
| Today | Store status and what is waiting for a yes |
| Campaigns | All campaigns, new campaign, ads. Results, Meta's raw data, audience tests, and Autopilot live in the same group |
| Store | Health (SEO, AI search, speed), inventory, orders and products |
| Store builder | Off unless the team switches it on for that brand from the Brands list. Draft theme, preview, launch |
| Market | Competitors, market research |
| Settings | Integrations, data sync, store builder (when on), a link into the brand portal |

Workspace pages, outside a brand: **Brands**, **Leads**, **Team**.

A new campaign starts as a chat with Remy. He asks only for what is missing (who sees it, daily budget, how long it runs), then opens that campaign's ad pipeline. An older six-step path is still in the app and on Today: Opportunities, Budget, Creative studio, Audience test, Run ads, Results. Shoots and the ad editor open from a campaign's ads. Creative insights is not in the nav yet.

Brands without a Shopify catalog come in through **Add a brand** (`/brands/new`): website or Shopify, then a line sheet, photos, and review. Cleo reads the site. The same setup lives in the brand portal.

## Agents

One Claude key (`ANTHROPIC_API_KEY`) runs every agent. With no key, they fall back to fixed text.

| Agent | Model | Job |
|---|---|---|
| Iris | Opus | Reads the site and decks, writes the brand profile, takes finished ads apart |
| Remy | Sonnet | Campaign chat, ad copy, shoot briefs, store copy |
| Otto | Sonnet | Checks what is missing before launch and scores ads |
| Cleo | Haiku | Catalog and sync notes, SEO copy, the portal chat |
| Kaviar AI | Sonnet | Concierge |
| Shoppers | Haiku | The people on an audience-test panel, before any spend |

## Stack

- Next.js 16 (App Router), React 19, TypeScript
- Postgres + Drizzle ORM (local Postgres in dev, Neon or any Postgres in production)
- Shopify Admin GraphQL API `2026-10` — OAuth with expiring offline tokens, bulk operations, webhooks
- Meta Marketing API `v26.0` — Facebook Login, ad-level daily insights, and a small set of writes
- Google Search Console, read-only
- Design system ported from the Figma boards (`src/app/globals.css`), Phosphor icons

## Run it locally

```bash
npm install
cp .env.example .env.local        # fill SESSION_SECRET, TOKEN_ENCRYPTION_KEY, CRON_SECRET (openssl rand -base64 32)
createdb kaviar                   # or point DATABASE_URL at any Postgres
createdb kaviar_crawl             # crawl, Kalodata, and page enrich write here
npm run db:migrate
DATABASE_URL=postgres://localhost:5432/kaviar_crawl npm run db:migrate
npm run db:seed                   # optional: a sample brand with realistic Shopify + Meta data
npm run dev                       # http://localhost:3000
```

The first visit to `/login` creates the owner account. Add teammates with:

```bash
npm run team:add -- --email jina@kaviar.ai --name Jina    # prints a one-time password
```

Optional keys, set in `.env.local` when you need that piece:

| Key | Used for |
|---|---|
| `ANTHROPIC_API_KEY` | Every agent |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Search Console. Redirect URI: `{APP_URL}/api/google/callback` |
| `HIGGSFIELD_API` or `HIGGSFIELD_API_KEY_ID` + `HIGGSFIELD_API_KEY_SECRET` | Shoot photos and clips. Without it, shoots use the AI gateway |
| `CREATOMATE_API_KEY` and a public token | The ad editor |
| `FOREPLAY_API_KEY` | Competitor-ad research. Without it, that source does not run |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | Private `themes` bucket for the Kaviar Starter theme |

## Supabase

Use the pooler connection string with full certificate verification:

```
DATABASE_URL=postgresql://postgres.<ref>:<password>@aws-1-us-east-1.pooler.supabase.com:5432/postgres?sslmode=verify-full&sslrootcert=certs/supabase-ca.crt
```

Crawl and enrich use a second Supabase project. Point `CRAWL_DATABASE_URL` at that project's session pooler. The app database keeps a published copy of the creator catalog.


`certs/supabase-ca.crt` is Supabase's public root CA (Project Settings → Database → SSL Configuration).
Migration `0002_enable_rls` turns on row-level security with no policies, so Supabase's REST API can't read
any table; the app connects as the owner and isn't affected.

The same project can hold the private `themes` bucket. That is separate from `DATABASE_URL` and needs the service role key above.

## Connect Shopify

1. In the Shopify Dev Dashboard, create an app. Set its redirect URL to `{APP_URL}/api/shopify/callback`
   and its app URL to `{APP_URL}/api/shopify/install`.
2. Access scopes: `read_orders, read_all_orders, read_products, read_inventory, read_customers`.
   `read_all_orders` (history older than 60 days) and customer data need approval in the app's
   **API access** / **Protected customer data** settings.
   SEO fixes that write product copy need `write_products`. The store builder needs `read_themes` and `write_themes`. A theme is installed as an unpublished draft and stays that way until a person publishes it.
3. Compliance webhooks (`customers/data_request`, `customers/redact`, `shop/redact`) → `{APP_URL}/api/shopify/webhooks`.
4. Put the client ID / secret in `SHOPIFY_API_KEY` / `SHOPIFY_API_SECRET`.
   The Raume store uses a separate app: `SHOPIFY_THERAUME_API_KEY` / `SHOPIFY_THERAUME_API_SECRET`.
   The public Kaviar app (Shopify App Store) has its own keys: `SHOPIFY_KAVIAR_API_KEY` / `SHOPIFY_KAVIAR_API_SECRET`. Once set, every store
   that is not Percent Science's or Raume's uses it. Do not put them in `SHOPIFY_API_KEY`: Percent Science's store is connected with that app.
5. In Kaviar: Brands → Add brand → Integrations → enter `brand.myshopify.com` → approve in Shopify.

Kaviar requests **expiring offline tokens** (`expiring=1`): 1-hour access tokens with a rotating 90-day
refresh token. Refreshes happen under a row lock so two syncs never rotate the same token. Order history
comes down through a bulk operation (one JSONL file, no per-query cost limit). After that every sync only reads
what changed (`updated_at` cursor), and order/product webhooks trigger a sync within a couple of minutes.

Webhooks need a public `https` `APP_URL`; locally the hourly pull covers it.

A line sheet (Excel, PDF, or a Google Sheet shared as "anyone with the link") is the product list when the brand has no Shopify catalog yet, and the cost list when it does. Rows land in `brand_products`.

## Connect Meta Ads

1. Create a Meta app with **Facebook Login for Business**. Valid OAuth redirect URI: `{APP_URL}/api/meta/callback`.
2. Permissions: `ads_read`, `business_management`. Add `ads_management` when Kaviar should create campaigns and apply approved changes. While the app is in development mode, anyone with a role on the
   app can connect without App Review.
3. Put the app ID / secret in `META_APP_ID` / `META_APP_SECRET`.
4. In Kaviar: Integrations → Connect Meta Ads → pick the brand's ad account.

The login token lasts about 60 days; Integrations shows when it needs reconnecting. Every call is signed with `appsecret_proof`.

Reads are campaigns, ads, and daily insights. Writes happen only after `ads_management` was granted and an access test passed on that ad account. Kaviar then creates campaigns paused, and Autopilot may pause a campaign, raise its daily budget by a fifth, or move part of one campaign's daily budget to another. Each write is read back and stored with the previous values so it can be undone. A campaign Kaviar creates stays paused, so placing ads does not start spend.

## Connect Google

Search Console is read-only (`webmasters.readonly`). Create an OAuth client with the Search Console API enabled, set the redirect URI to `{APP_URL}/api/google/callback`, and put the client id and secret in `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`. Connect it from the brand's store health screen.

## How "verified" numbers work

Meta counts a sale when someone saw or clicked an ad within its attribution window, including orders that
arrived through Google or email. Shopify only knows an order came from Meta if the visit carried Meta UTMs.
Kaviar shows both and makes decisions on the Shopify number.

Paste these URL parameters into every Meta ad so each order also names its campaign and ad:

```
utm_source=facebook&utm_medium=paid&utm_campaign={{campaign.id}}&utm_content={{ad.id}}&utm_term={{adset.id}}
```

Performance → **Which ad sold what** joins those orders to their line items.

## Sync schedule

- Vercel Cron calls `/api/cron/sync` hourly (`vercel.json`, at minute 7) with `Authorization: Bearer $CRON_SECRET`.
- **Sync now** on any brand page starts one immediately; runs never overlap (unique index on running rows).
- Meta insights for the last 7 days are re-read every run, because Meta restates recent days.

## Layout

```
src/app/(marketing)            Landing page (/), Book a call, privacy
src/app/(workspace)            Brands, Leads, Team
src/app/(onboarding)           Add a brand: source, basics, assets, analysis, review
src/app/(brand)/brands/[slug]  Team console for one brand
src/app/portal                 Brand sign-in, setup, Today, assets, account
src/app/deck                   Pitch deck
src/app/api                    Shopify, Meta, and Google OAuth; webhooks; cron; campaign chat
src/lib/shopify                OAuth, GraphQL client with token refresh, bulk operations, mappers, sync
src/lib/meta                   OAuth, Graph client, insights sync, paused campaign create, approved writes
src/lib/google                 Search Console, read-only
src/lib/sync                   Orchestrator (runs, cursors, locking) and order attribution
src/lib/growth                 Today, campaigns, the six-step flow, plans, Autopilot
src/lib/creative               Remy, shoots, the editor, ad scoring
src/lib/research               Market research, competitor ads
src/lib/audience               Synthetic shopper panels
src/lib/store                  Store builder
src/lib/seo                    Store health and the fixes written back to Shopify
src/lib/portal                 Brand setup, line sheets, Cleo in the portal
src/lib/ai                     Agent client and cached notes
src/lib/queries                SQL the pages use
```

## Security

- Shopify, Meta, and Google tokens are encrypted at rest (AES-256-GCM, `TOKEN_ENCRYPTION_KEY`).
- OAuth state lives in a signed, 10-minute, httpOnly cookie; Shopify callbacks and webhooks are HMAC-verified.
- Sessions are random tokens stored hashed; passwords use scrypt.
- Customers are stored as ids, order counts and spend — no names, emails or addresses.
- A `brand` member is limited to the brands on `member_brands` and is sent to the portal if they open a team URL.

## Tests

```bash
npm test          # unit tests + an end-to-end sync against a real Postgres (kaviar_test) with Shopify/Meta mocked
npm run typecheck
npm run lint
```
