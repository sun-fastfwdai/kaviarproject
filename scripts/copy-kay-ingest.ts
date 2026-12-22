/**
 * Copy Kay ingest tables into Kaviar.
 *
 * Local:
 *   npx tsx scripts/copy-kay-ingest.ts --yes --confirm localhost:5432/kaviar
 *
 * The destination label must match the database name in the confirm flag.
 * Local copies use the Postgres container that already holds creator_test and
 * kaviar. A remote copy needs SOURCE_DATABASE_URL and DATABASE_URL.
 * `--crawl-only` copies the following-crawl tables and leaves Kalodata alone.
 */
import { execFileSync } from "node:child_process";

const CRAWL_TABLES = [
  "tiktok_accounts",
  "tiktok_follow_edges",
  "tiktok_seeds",
  "tiktok_crawl_runs",
  "tiktok_page_stats",
] as const;

const TABLES = [
  ...CRAWL_TABLES,
  "tiktok_kalodata_creators",
  "tiktok_kalodata_creator_categories",
  "tiktok_kalodata_list_pages",
  "tiktok_kalodata_creator_forecasts",
  "tiktok_kalodata_stats",
  "tiktok_kalodata_video_pulls",
  "tiktok_kalodata_videos",
  "tiktok_kalodata_video_products",
  "tiktok_kalodata_video_ones",
  "tiktok_kalodata_video_enrich",
  "tiktok_shop_products",
  "tiktok_kalodata_creator_products",
  "tiktok_kalodata_product_pulls",
  "tiktok_tikhub_sample",
  "tiktok_tikhub_videos",
  "tiktok_tikhub_profiles",
  "creator_page_videos",
  "creator_page_profiles",
] as const;

const CONTAINER = process.env.KAY_PG_CONTAINER ?? "seedingly_cursor-postgres-1";
const confirmed = process.argv.includes("--yes");
const confirmAt = process.argv.indexOf("--confirm");
const confirm = confirmAt >= 0 ? process.argv[confirmAt + 1] : "";
const delta = process.argv.includes("--delta");
const crawlOnly = process.argv.includes("--crawl-only");
const tables = crawlOnly ? CRAWL_TABLES : TABLES;

function labelOf(url: string) {
  const parsed = new URL(url);
  return `${parsed.host}${parsed.pathname}`;
}

function localDocker() {
  return !process.env.SOURCE_DATABASE_URL;
}

function sqlLocal(db: string, statement: string) {
  return execFileSync("docker", ["exec", CONTAINER, "psql", "-U", "postgres", "-d", db, "-v", "ON_ERROR_STOP=1", "-tAc", statement], { encoding: "utf8" });
}

function copyLocal(table: string) {
  if (!delta) sqlLocal("kaviar", `TRUNCATE ${table} CASCADE`);
  const cols = sqlLocal("creator_test", `SELECT string_agg(quote_ident(column_name), ', ' ORDER BY ordinal_position) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = '${table}'`).trim();
  const out = `\\copy (SELECT ${cols} FROM ${table}) TO STDOUT WITH (FORMAT binary)`;
  const inn = `\\copy ${table} (${cols}) FROM STDIN WITH (FORMAT binary)`;
  if (delta) {
    // Replace the destination table from the source snapshot. The crawl is
    // stopped, so the source is the latest full copy.
    sqlLocal("kaviar", `TRUNCATE ${table} CASCADE`);
  }
  execFileSync("docker", ["exec", CONTAINER, "bash", "-lc", `psql -U postgres -d creator_test -v ON_ERROR_STOP=1 -c ${JSON.stringify(out)} | psql -U postgres -d kaviar -v ON_ERROR_STOP=1 -c ${JSON.stringify(inn)}`], { stdio: "inherit" });
}

if (!confirmed || !confirm) {
  console.error("Pass --yes --confirm <host/database> for the destination.");
  process.exit(1);
}

if (localDocker()) {
  const dest = "localhost:5432/kaviar";
  if (confirm !== dest) {
    console.error(`Refusing. Confirm must be ${dest}.`);
    process.exit(1);
  }
  const current = sqlLocal("kaviar", "SELECT current_database()").trim();
  if (current !== "kaviar") {
    console.error(`Refusing destination ${current}.`);
    process.exit(1);
  }
  console.log(`Copy creator_test → ${dest}${delta ? " (delta)" : ""}${crawlOnly ? " (crawl only)" : ""}`);
  for (const table of tables) {
    copyLocal(table);
    const src = sqlLocal("creator_test", `SELECT count(*) FROM ${table}`).trim();
    const dst = sqlLocal("kaviar", `SELECT count(*) FROM ${table}`).trim();
    console.log(`${table} ${src} → ${dst}`);
    if (src !== dst) process.exit(1);
  }
  process.exit(0);
}

const source = process.env.SOURCE_DATABASE_URL ?? "";
const destUrl = process.env.DATABASE_URL ?? "";
if (!source || !destUrl) {
  console.error("SOURCE_DATABASE_URL and DATABASE_URL are required for a remote copy.");
  process.exit(1);
}
const destLabel = labelOf(destUrl);
if (confirm !== destLabel) {
  console.error(`Refusing. Confirm must be ${destLabel}.`);
  process.exit(1);
}
if (process.env.GITHUB_ACTIONS === "true" && process.env.GITHUB_REF !== "refs/heads/dev" && process.env.GITHUB_REF !== "refs/heads/main") {
  console.error("Remote copy from GitHub Actions runs only on dev or main.");
  process.exit(1);
}
console.log(`Copy ${labelOf(source)} → ${destLabel}${delta ? " (delta)" : ""}${crawlOnly ? " (crawl only)" : ""}`);

function psql(url: string, statement: string) {
  return execFileSync("psql", [url, "-v", "ON_ERROR_STOP=1", "-tAc", statement], { encoding: "utf8" });
}

for (const table of tables) {
  psql(destUrl, `TRUNCATE ${table} CASCADE`);
  const cols = psql(source, `SELECT string_agg(quote_ident(column_name), ', ' ORDER BY ordinal_position) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = '${table}'`).trim();
  const out = `\\copy (SELECT ${cols} FROM ${table}) TO STDOUT WITH (FORMAT binary)`;
  const inn = `\\copy ${table} (${cols}) FROM STDIN WITH (FORMAT binary)`;
  execFileSync("bash", ["-lc", `psql ${JSON.stringify(source)} -v ON_ERROR_STOP=1 -c ${JSON.stringify(out)} | psql ${JSON.stringify(destUrl)} -v ON_ERROR_STOP=1 -c ${JSON.stringify(inn)}`], { stdio: "inherit" });
  const src = psql(source, `SELECT count(*) FROM ${table}`).trim();
  const dst = psql(destUrl, `SELECT count(*) FROM ${table}`).trim();
  console.log(`${table} ${src} → ${dst}`);
  if (src !== dst) process.exit(1);
}
