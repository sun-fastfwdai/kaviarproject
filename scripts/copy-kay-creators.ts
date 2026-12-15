/**
 * Copy Kay's creator roster and catalog from local creator_test into kaviar.
 * Influencers and the Kalodata catalog copy as-is. Kay brands that own a
 * campaign or a mailbox are created in kaviar with the same id, then their
 * campaigns, mail, drafts, and threads are copied. scripts/kay-brand-map.json
 * can still point a Kay brand at a different Kaviar brand.
 *
 * npm run db:copy-kay
 */
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";

const CONTAINER = process.env.KAY_PG_CONTAINER ?? "seedingly_cursor-postgres-1";
const map = JSON.parse(readFileSync(new URL("./kay-brand-map.json", import.meta.url), "utf8")) as Record<string, string>;
const pairs: [string, string][] = Object.entries(map).filter(([from, to]) => /^[0-9a-f-]{36}$/i.test(from) && /^[0-9a-f-]{36}$/i.test(to));

function sql(db: string, statement: string) {
  execFileSync("docker", ["exec", CONTAINER, "psql", "-U", "postgres", "-d", db, "-v", "ON_ERROR_STOP=1", "-c", statement], { stdio: "inherit" });
}
function ask(db: string, statement: string) {
  return execFileSync("docker", ["exec", CONTAINER, "psql", "-U", "postgres", "-d", db, "-tAc", statement], { encoding: "utf8" });
}
function pipe(query: string, dest: string) {
  const out = `\\copy (${query}) TO STDOUT WITH (FORMAT binary)`;
  const inn = `\\copy ${dest} FROM STDIN WITH (FORMAT binary)`;
  execFileSync("docker", ["exec", CONTAINER, "bash", "-lc", `psql -U postgres -d creator_test -v ON_ERROR_STOP=1 -c ${JSON.stringify(out)} | psql -U postgres -d kaviar -v ON_ERROR_STOP=1 -c ${JSON.stringify(inn)}`], { stdio: "inherit" });
}
function stage(name: string, ddl: string, query: string, insert: string) {
  sql("kaviar", `DROP TABLE IF EXISTS ${name}`);
  sql("kaviar", ddl);
  pipe(query, name);
  sql("kaviar", insert);
}

const INF = "id, handle, platform, name, email, contact_methods, followers, engagement_rate, niche, audience_demographics, external_ref, created_at, updated_at, image_url, is_verified, location_city, location_country, platform_account_type, profile_url, work_platform_id, kalodata_creator_id";
const KALO = "creator_id, username, nickname, followers, revenue, revenue_growth_rate, content_views, sales_volume, video_revenue, live_revenue, level, source_range, first_range, last_range, pulled_at, updated_at, email, rank, region";

if (ask("kaviar", "SELECT count(*) FROM influencers").trim() === "0") pipe(`SELECT ${INF} FROM influencers`, `influencers (${INF})`);
if (ask("kaviar", "SELECT count(*) FROM tiktok_kalodata_creators").trim() === "0") pipe(`SELECT ${KALO} FROM tiktok_kalodata_creators`, `tiktok_kalodata_creators (${KALO})`);

stage("kay_stg_brands", "CREATE TABLE IF NOT EXISTS kay_stg_brands (id uuid, slug text, name text, website text, timezone text, daily_send_limit int, send_every_minutes int, created_at timestamp)",
  "SELECT id, slug, name, website, COALESCE(NULLIF(timezone, ''), 'America/Los_Angeles'), daily_send_limit, first_touch_send_interval_minutes, created_at FROM brands WHERE id IN (SELECT brand_id FROM campaigns UNION SELECT brand_id FROM brand_outreach_mailboxes)",
  `INSERT INTO brands (id, slug, name, website, timezone, daily_send_limit, send_every_minutes, created_at)
   SELECT id, slug, name, website, timezone, daily_send_limit, send_every_minutes, created_at FROM kay_stg_brands
   ON CONFLICT (id) DO NOTHING`);
for (const id of ask("kaviar", "SELECT id FROM kay_stg_brands").trim().split("\n").filter(Boolean)) {
  if (!pairs.some(([from]) => from === id)) pairs.push([id, id]);
}

stage("kay_stg_campaigns", "CREATE TABLE IF NOT EXISTS kay_stg_campaigns (id uuid, brand_id uuid, agency_id uuid, name text, stage text, status text, created_at timestamp, updated_at timestamp, playbook text, call_scheduling_url text, first_touch_template jsonb)",
  "SELECT id, brand_id, agency_id, name, stage, status, created_at, updated_at, playbook, call_scheduling_url, first_touch_template FROM campaigns",
  pairs.length
    ? `INSERT INTO campaigns (id, brand_id, agency_id, created_by, name, stage, status, created_at, updated_at, playbook, call_scheduling_url, first_touch_template)
       SELECT c.id, m.kaviar_brand, c.agency_id, NULL, c.name, c.stage, c.status, c.created_at, c.updated_at, c.playbook, c.call_scheduling_url, c.first_touch_template
       FROM kay_stg_campaigns c JOIN (VALUES ${pairs.map(([a, b]) => `('${a}'::uuid,'${b}'::uuid)`).join(",")}) AS m(kay_brand, kaviar_brand) ON m.kay_brand = c.brand_id
       ON CONFLICT (id) DO NOTHING`
    : "SELECT 1");

stage("kay_stg_briefs", "CREATE TABLE IF NOT EXISTS kay_stg_briefs (id uuid, campaign_id uuid, objective text, target_audience jsonb, product_info jsonb, content_guidelines text, timeline jsonb, budget numeric, platform_requirements jsonb, deliverables jsonb, ready boolean, created_at timestamp, updated_at timestamp, posting_requirements jsonb, usage_rights jsonb, compensation jsonb, intake jsonb, proposal jsonb)",
  "SELECT id, campaign_id, objective, target_audience, product_info, content_guidelines, timeline, budget, platform_requirements, deliverables, ready, created_at, updated_at, posting_requirements, usage_rights, compensation, intake, proposal FROM campaign_briefs",
  "INSERT INTO campaign_briefs (id, campaign_id, objective, target_audience, product_info, content_guidelines, timeline, budget, platform_requirements, deliverables, ready, created_at, updated_at, posting_requirements, usage_rights, compensation, intake, proposal) SELECT * FROM kay_stg_briefs WHERE campaign_id IN (SELECT id FROM campaigns) ON CONFLICT (id) DO NOTHING");

stage("kay_stg_forms", "CREATE TABLE IF NOT EXISTS kay_stg_forms (id uuid, campaign_id uuid, token text, title text, compensation jsonb, requirements jsonb, fields jsonb, active boolean, sent_at timestamp, created_at timestamp, updated_at timestamp, copy jsonb, products jsonb, invite_secret text)",
  "SELECT id, campaign_id, token, title, compensation, requirements, fields, active, sent_at, created_at, updated_at, copy, products, invite_secret FROM campaign_forms",
  "INSERT INTO campaign_forms SELECT * FROM kay_stg_forms WHERE campaign_id IN (SELECT id FROM campaigns) ON CONFLICT (id) DO NOTHING");

stage("kay_stg_oncamp", "CREATE TABLE IF NOT EXISTS kay_stg_oncamp (id uuid, campaign_id uuid, influencer_id uuid, match_score numeric, stage text, approval_status text, contact_status text, last_contacted_at timestamp, application_data jsonb, applied_at timestamp, created_at timestamp, updated_at timestamp)",
  "SELECT id, campaign_id, influencer_id, match_score, stage, approval_status, contact_status, last_contacted_at, application_data, applied_at, created_at, updated_at FROM campaign_influencers",
  "INSERT INTO campaign_influencers SELECT * FROM kay_stg_oncamp WHERE campaign_id IN (SELECT id FROM campaigns) AND influencer_id IN (SELECT id FROM influencers) ON CONFLICT (id) DO NOTHING");

stage("kay_stg_deals", "CREATE TABLE IF NOT EXISTS kay_stg_deals (id uuid, campaign_influencer_id uuid, agreement_status text, offered_compensation jsonb, negotiated_compensation jsonb, form_url text, form_token text, form_sent_at timestamp, form_completed_at timestamp, timeline_ok boolean, timeline_note text, metadata jsonb, created_at timestamp, updated_at timestamp)",
  "SELECT id, campaign_influencer_id, agreement_status, offered_compensation, negotiated_compensation, form_url, form_token, form_sent_at, form_completed_at, timeline_ok, timeline_note, metadata, created_at, updated_at FROM campaign_influencer_deals",
  "INSERT INTO campaign_influencer_deals SELECT * FROM kay_stg_deals WHERE campaign_influencer_id IN (SELECT id FROM campaign_influencers) ON CONFLICT (id) DO NOTHING");

stage("kay_stg_ship", "CREATE TABLE IF NOT EXISTS kay_stg_ship (id uuid, campaign_influencer_id uuid, carrier text, tracking_number text, address jsonb, address_status text, delivery_status text, shipped_at timestamp, delivered_at timestamp, created_at timestamp, updated_at timestamp, product text)",
  "SELECT id, campaign_influencer_id, carrier, tracking_number, address, address_status, delivery_status, shipped_at, delivered_at, created_at, updated_at, product FROM shipments",
  "INSERT INTO shipments SELECT * FROM kay_stg_ship WHERE campaign_influencer_id IN (SELECT id FROM campaign_influencers) ON CONFLICT (id) DO NOTHING");

stage("kay_stg_posts", "CREATE TABLE IF NOT EXISTS kay_stg_posts (id uuid, campaign_influencer_id uuid, platform text, deadline date, status text, post_url text, engagement_snapshot jsonb, rights_cleared boolean, storage_asset_key text, created_at timestamp, updated_at timestamp)",
  "SELECT id, campaign_influencer_id, platform, deadline, status, post_url, engagement_snapshot, rights_cleared, storage_asset_key, created_at, updated_at FROM content_posts",
  "INSERT INTO content_posts SELECT * FROM kay_stg_posts WHERE campaign_influencer_id IN (SELECT id FROM campaign_influencers) ON CONFLICT (id) DO NOTHING");

stage("kay_stg_scores", "CREATE TABLE IF NOT EXISTS kay_stg_scores (id uuid, campaign_influencer_id uuid, product_id text, model_version text, win_probability numeric, expected_contribution numeric, band text, reason text, status text, computed_at timestamp)",
  "SELECT id, campaign_influencer_id, product_id, model_version, win_probability, expected_contribution, band, reason, status, computed_at FROM creator_scores",
  "INSERT INTO creator_scores SELECT * FROM kay_stg_scores WHERE campaign_influencer_id IN (SELECT id FROM campaign_influencers) ON CONFLICT (id) DO NOTHING");

stage("kay_stg_pay", "CREATE TABLE IF NOT EXISTS kay_stg_pay (id uuid, campaign_influencer_id uuid, amount numeric, status text, paid_at timestamp, created_at timestamp, updated_at timestamp, currency text)",
  "SELECT id, campaign_influencer_id, amount, status, paid_at, created_at, updated_at, currency FROM creator_payments",
  "INSERT INTO creator_payments SELECT * FROM kay_stg_pay WHERE campaign_influencer_id IN (SELECT id FROM campaign_influencers) ON CONFLICT (id) DO NOTHING");

stage("kay_stg_contracts", "CREATE TABLE IF NOT EXISTS kay_stg_contracts (id uuid, campaign_influencer_id uuid, campaign_id uuid, version int, play text, terms jsonb, compensation jsonb, terms_hash text, signer_ip text, signer_user_agent text, signed_at timestamp, created_at timestamp)",
  "SELECT id, campaign_influencer_id, campaign_id, version, play, terms, compensation, terms_hash, signer_ip, signer_user_agent, signed_at, created_at FROM creator_contracts",
  "INSERT INTO creator_contracts SELECT * FROM kay_stg_contracts WHERE campaign_id IN (SELECT id FROM campaigns) ON CONFLICT (id) DO NOTHING");

if (pairs.length) {
  const values = pairs.map(([a, b]) => `('${a}'::uuid,'${b}'::uuid)`).join(",");
  stage("kay_stg_subs", "CREATE TABLE IF NOT EXISTS kay_stg_subs (id uuid, brand_id uuid, identity text, campaign_id uuid, handle text, platform text, full_name text, email text, phone text, active boolean, created_at timestamp, updated_at timestamp, token text)",
    "SELECT id, brand_id, identity, campaign_id, handle, platform, full_name, email, phone, active, created_at, updated_at, token FROM creator_subscriptions",
    `INSERT INTO creator_subscriptions (id, brand_id, identity, campaign_id, handle, platform, full_name, email, phone, active, created_at, updated_at, token)
     SELECT s.id, m.kaviar_brand, s.identity, CASE WHEN s.campaign_id IN (SELECT id FROM campaigns) THEN s.campaign_id ELSE NULL END, s.handle, s.platform, s.full_name, s.email, s.phone, s.active, s.created_at, s.updated_at, s.token
     FROM kay_stg_subs s JOIN (VALUES ${values}) AS m(kay_brand, kaviar_brand) ON m.kay_brand = s.brand_id
     ON CONFLICT (id) DO NOTHING`);
}

stage("kay_stg_form_rows", "CREATE TABLE IF NOT EXISTS kay_stg_form_rows (id uuid, campaign_form_id uuid, campaign_id uuid, campaign_influencer_id uuid, full_name text, email text, phone text, handle text, platform text, payment_details jsonb, address jsonb, timeline_ok boolean, timeline_note text, compensation_snapshot jsonb, agreed boolean, submitted_at timestamp, future_campaigns boolean, channels jsonb, via text)",
  "SELECT id, campaign_form_id, campaign_id, campaign_influencer_id, full_name, email, phone, handle, platform, payment_details, address, timeline_ok, timeline_note, compensation_snapshot, agreed, submitted_at, future_campaigns, channels, via FROM campaign_form_submissions",
  "INSERT INTO campaign_form_submissions SELECT * FROM kay_stg_form_rows WHERE campaign_id IN (SELECT id FROM campaigns) AND campaign_form_id IN (SELECT id FROM campaign_forms) ON CONFLICT (id) DO NOTHING");

stage("kay_stg_email", "CREATE TABLE IF NOT EXISTS kay_stg_email (id uuid, provider text, email text, access_token text, refresh_token text, expires_at timestamp, scope text, status text, oauth_client_id text, gmail_history_id text, gmail_watch_expires_at timestamp, last_sent_at timestamp, created_at timestamp, updated_at timestamp)",
  "SELECT id, provider, email, access_token, refresh_token, expires_at, scope, status, oauth_client_id, gmail_history_id, gmail_watch_expires_at, last_sent_at, created_at, updated_at FROM email_connections",
  `INSERT INTO email_connections (id, provider, email, access_token, refresh_token, expires_at, scope, status, oauth_client_id, gmail_history_id, gmail_watch_expires_at, last_sent_at, created_at, updated_at)
   SELECT * FROM kay_stg_email
   ON CONFLICT (id) DO UPDATE SET
     gmail_history_id = COALESCE(email_connections.gmail_history_id, EXCLUDED.gmail_history_id),
     gmail_watch_expires_at = COALESCE(email_connections.gmail_watch_expires_at, EXCLUDED.gmail_watch_expires_at)`);

stage("kay_stg_pins", "CREATE TABLE IF NOT EXISTS kay_stg_pins (brand_id uuid, email_connection_id uuid, created_at timestamp)",
  "SELECT brand_id, email_connection_id, created_at FROM brand_outreach_mailboxes",
  "INSERT INTO brand_outreach_mailboxes (brand_id, email_connection_id, created_at) SELECT * FROM kay_stg_pins WHERE brand_id IN (SELECT id FROM brands) AND email_connection_id IN (SELECT id FROM email_connections) ON CONFLICT DO NOTHING");

stage("kay_stg_creator_box", "CREATE TABLE IF NOT EXISTS kay_stg_creator_box (id uuid, brand_id uuid, creator_email text, influencer_id uuid, email_connection_id uuid, assigned_at timestamp, last_sent_at timestamp)",
  "SELECT id, brand_id, creator_email, influencer_id, email_connection_id, assigned_at, last_sent_at FROM creator_outreach_mailboxes",
  `INSERT INTO creator_outreach_mailboxes (id, brand_id, creator_email, influencer_id, email_connection_id, assigned_at, last_sent_at)
   SELECT id, brand_id, lower(creator_email), CASE WHEN influencer_id IN (SELECT id FROM influencers) THEN influencer_id ELSE NULL END, email_connection_id, assigned_at, last_sent_at
   FROM kay_stg_creator_box WHERE brand_id IN (SELECT id FROM brands) AND email_connection_id IN (SELECT id FROM email_connections)
   ON CONFLICT (id) DO NOTHING`);

stage("kay_stg_drafts", "CREATE TABLE IF NOT EXISTS kay_stg_drafts (id uuid, campaign_id uuid, campaign_influencer_id uuid, intent text, thread_mode text, subject text, body text, status text, approved_at timestamp, sent_at timestamp, gmail_message_id text, created_at timestamp, updated_at timestamp)",
  "SELECT id, campaign_id, campaign_influencer_id, intent, thread_mode, subject, body, status, approved_at, sent_at, gmail_message_id, created_at, updated_at FROM outreach_drafts",
  `INSERT INTO outreach_drafts (id, campaign_id, campaign_influencer_id, intent, thread_mode, subject, body, status, approved_at, sent_at, gmail_message_id, created_at, updated_at)
   SELECT id, campaign_id, campaign_influencer_id, CASE WHEN intent = 'first_touch' THEN 'first_touch' ELSE 'reply' END, COALESCE(thread_mode, 'reply'), subject, body,
     CASE WHEN status = 'pending_approval' THEN 'pending_approval' WHEN status = 'sent' THEN 'sent' ELSE status END,
     approved_at, sent_at, gmail_message_id, created_at, updated_at
   FROM kay_stg_drafts WHERE campaign_id IN (SELECT id FROM campaigns) AND campaign_influencer_id IN (SELECT id FROM campaign_influencers) AND subject IS NOT NULL AND body IS NOT NULL
   ON CONFLICT (id) DO NOTHING`);

stage("kay_stg_jobs", "CREATE TABLE IF NOT EXISTS kay_stg_jobs (id uuid, draft_id uuid, campaign_id uuid, brand_id uuid, kind text, status text, available_at timestamp, attempts int, last_error text, created_at timestamp, updated_at timestamp, defer_reason text)",
  "SELECT id, draft_id, campaign_id, brand_id, kind, status, available_at, attempts, last_error, created_at, updated_at, defer_reason FROM outreach_send_jobs",
  `INSERT INTO outreach_send_jobs (id, draft_id, campaign_id, brand_id, kind, status, available_at, attempts, last_error, created_at, updated_at, defer_reason)
   SELECT * FROM kay_stg_jobs WHERE draft_id IN (SELECT id FROM outreach_drafts) AND campaign_id IN (SELECT id FROM campaigns) AND brand_id IN (SELECT id FROM brands)
   ON CONFLICT (id) DO NOTHING`);

stage("kay_stg_threads", "CREATE TABLE IF NOT EXISTS kay_stg_threads (id uuid, campaign_influencer_id uuid, gmail_thread_id text, email_connection_id uuid, last_checked_at timestamp, last_message_at timestamp, status text)",
  "SELECT id, campaign_influencer_id, gmail_thread_id, email_connection_id, last_checked_at, last_message_at, status FROM email_threads",
  `INSERT INTO email_threads (id, campaign_influencer_id, gmail_thread_id, email_connection_id, last_checked_at, last_message_at, status)
   SELECT id, campaign_influencer_id, gmail_thread_id, CASE WHEN email_connection_id IN (SELECT id FROM email_connections) THEN email_connection_id ELSE NULL END, last_checked_at, last_message_at, COALESCE(status, 'active')
   FROM kay_stg_threads WHERE campaign_influencer_id IN (SELECT id FROM campaign_influencers)
   ON CONFLICT (id) DO UPDATE SET
     last_checked_at = COALESCE(email_threads.last_checked_at, EXCLUDED.last_checked_at)`);

stage("kay_stg_messages", "CREATE TABLE IF NOT EXISTS kay_stg_messages (id uuid, thread_id uuid, direction text, gmail_message_id text, rfc_message_id text, from_addr text, to_addr text, subject text, body_text text, email_connection_id uuid, source_draft_id uuid, received_at timestamp, created_at timestamp)",
  "SELECT id, thread_id, direction, gmail_message_id, rfc_message_id, from_addr, to_addr, subject, body_text, email_connection_id, source_draft_id, received_at, created_at FROM email_messages",
  `INSERT INTO email_messages (id, thread_id, direction, intent, gmail_message_id, rfc_message_id, from_addr, to_addr, subject, body_text, email_connection_id, received_at, created_at)
   SELECT m.id, m.thread_id, m.direction, d.intent, NULLIF(m.gmail_message_id, ''), m.rfc_message_id, m.from_addr, m.to_addr, m.subject, COALESCE(m.body_text, ''), CASE WHEN m.email_connection_id IN (SELECT id FROM email_connections) THEN m.email_connection_id ELSE NULL END, m.received_at, m.created_at
   FROM kay_stg_messages m LEFT JOIN kay_stg_drafts d ON d.id = m.source_draft_id
   WHERE m.thread_id IN (SELECT id FROM email_threads)
   ON CONFLICT (id) DO NOTHING`);

stage("kay_stg_reminders", "CREATE TABLE IF NOT EXISTS kay_stg_reminders (id uuid, campaign_id uuid, campaign_influencer_id uuid, kind text, due_at timestamp, status text, note text, created_by text, fired_at timestamp, created_at timestamp, updated_at timestamp)",
  "SELECT id, campaign_id, campaign_influencer_id, kind, due_at, status, note, created_by, fired_at, created_at, updated_at FROM creator_reminders",
  `INSERT INTO creator_reminders (id, campaign_id, campaign_influencer_id, kind, due_at, status, note, created_by, fired_at, created_at, updated_at)
   SELECT * FROM kay_stg_reminders WHERE campaign_id IN (SELECT id FROM campaigns) AND campaign_influencer_id IN (SELECT id FROM campaign_influencers)
   ON CONFLICT (id) DO NOTHING`);

sql("kaviar", "DROP TABLE IF EXISTS kay_stg_campaigns, kay_stg_briefs, kay_stg_forms, kay_stg_oncamp, kay_stg_deals, kay_stg_ship, kay_stg_posts, kay_stg_scores, kay_stg_pay, kay_stg_contracts, kay_stg_subs, kay_stg_form_rows, kay_stg_brands, kay_stg_email, kay_stg_pins, kay_stg_creator_box, kay_stg_drafts, kay_stg_jobs, kay_stg_threads, kay_stg_messages, kay_stg_reminders");

const counted = [
  ["influencers", "influencers"],
  ["kalodata", "tiktok_kalodata_creators"],
  ["campaigns", "campaigns"],
  ["on_campaign", "campaign_influencers"],
  ["briefs", "campaign_briefs"],
  ["forms", "campaign_forms"],
  ["submissions", "campaign_form_submissions"],
  ["reminders", "creator_reminders"],
  ["drafts", "outreach_drafts"],
  ["threads", "email_threads"],
  ["messages", "email_messages"],
  ["mailboxes", "email_connections"],
] as const;
for (const [label, table] of counted) {
  const source = ask("creator_test", `SELECT count(*) FROM ${table}`).trim();
  const kaviar = ask("kaviar", `SELECT count(*) FROM ${table}`).trim();
  process.stdout.write(`${label}\tsource ${source}\tkaviar ${kaviar}\n`);
}
process.stdout.write(ask("creator_test", "SELECT 'source drafts ' || status || ' ' || count(*) || E'\\n' FROM outreach_drafts GROUP BY status ORDER BY status"));
process.stdout.write(ask("kaviar", "SELECT 'kaviar drafts ' || status || ' ' || count(*) || E'\\n' FROM outreach_drafts GROUP BY status ORDER BY status"));
process.stdout.write(ask("creator_test", "SELECT 'source history ' || count(*) FILTER (WHERE gmail_history_id IS NOT NULL) || ' of ' || count(*) || E'\\n' FROM email_connections"));
process.stdout.write(ask("kaviar", "SELECT 'kaviar history ' || count(*) FILTER (WHERE gmail_history_id IS NOT NULL) || ' of ' || count(*) || E'\\n' FROM email_connections"));
const sourceCampaigns = ask("creator_test", "SELECT c.id::text || ' ' || b.slug FROM campaigns c JOIN brands b ON b.id = c.brand_id ORDER BY 1").trim().split("\n").filter(Boolean);
const kaviarCampaigns = new Set(ask("kaviar", "SELECT id::text FROM campaigns").trim().split("\n").filter(Boolean));
const missing = sourceCampaigns.filter((line) => !kaviarCampaigns.has(line.split(" ")[0]));
process.stdout.write(missing.length ? `source campaigns missing in kaviar: ${missing.map((line) => line.split(" ").slice(1).join(" ")).join(", ")}\n` : "source campaigns all present in kaviar\n");
if (!pairs.length) console.log("No brand map in scripts/kay-brand-map.json — Kay campaigns were not copied.");
