/**
 * Copy crawl, enrich, and Kalodata tables from the app database into the crawl database.
 *
 *   npx tsx scripts/copy-app-crawl-to-crawl-db.ts --yes --confirm localhost:5432/kaviar_crawl
 *
 * Use this once at cutover, while crawl and enrich are stopped.
 */
import { execFileSync } from "node:child_process";
import { Pool } from "pg";

const TABLES = [
  "tiktok_accounts",
  "tiktok_follow_edges",
  "tiktok_seeds",
  "tiktok_crawl_runs",
  "tiktok_page_stats",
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
  "creator_page_enrich_jobs",
  "creator_page_enrich_claims",
] as const;

const CONTAINER = process.env.KAY_PG_CONTAINER ?? "seedingly_cursor-postgres-1";

function labelOf(url: string) {
  const parsed = new URL(url);
  return `${parsed.host}${parsed.pathname}`;
}

function dbName(url: string) {
  return new URL(url).pathname.replace(/^\//, "");
}

function isLocal(url: string) {
  const host = new URL(url).hostname;
  return host === "localhost" || host === "127.0.0.1";
}

const confirmed = process.argv.includes("--yes");
const confirmAt = process.argv.indexOf("--confirm");
const confirm = confirmAt >= 0 ? process.argv[confirmAt + 1] : "";
const sourceUrl = process.env.DATABASE_URL ?? "";
const destUrl = process.env.CRAWL_DATABASE_URL ?? "";

if (!confirmed || !confirm) {
  console.error("Pass --yes --confirm <host/database> for the crawl database.");
  process.exit(1);
}
if (!sourceUrl || !destUrl) {
  console.error("DATABASE_URL and CRAWL_DATABASE_URL are required.");
  process.exit(1);
}
if (labelOf(destUrl) !== confirm) {
  console.error(`Confirm ${confirm} does not match ${labelOf(destUrl)}.`);
  process.exit(1);
}

function sqlLocal(db: string, statement: string) {
  return execFileSync("docker", ["exec", CONTAINER, "psql", "-U", "postgres", "-d", db, "-v", "ON_ERROR_STOP=1", "-tAc", statement], { encoding: "utf8" });
}

function copyLocal(table: string) {
  const sourceDb = dbName(sourceUrl);
  const destDb = dbName(destUrl);
  sqlLocal(destDb, `TRUNCATE ${table} CASCADE`);
  const cols = sqlLocal(sourceDb, `SELECT string_agg(quote_ident(column_name), ', ' ORDER BY ordinal_position) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = '${table}'`).trim();
  if (!cols) {
    console.log(`skip ${table}`);
    return;
  }
  const out = `\\copy (SELECT ${cols} FROM ${table}) TO STDOUT WITH (FORMAT binary)`;
  const inn = `\\copy ${table} (${cols}) FROM STDIN WITH (FORMAT binary)`;
  execFileSync("docker", ["exec", CONTAINER, "bash", "-lc", `psql -U postgres -d ${sourceDb} -v ON_ERROR_STOP=1 -c ${JSON.stringify(out)} | psql -U postgres -d ${destDb} -v ON_ERROR_STOP=1 -c ${JSON.stringify(inn)}`], { stdio: "inherit" });
  const src = sqlLocal(sourceDb, `SELECT count(*) FROM ${table}`).trim();
  const dst = sqlLocal(destDb, `SELECT count(*) FROM ${table}`).trim();
  console.log(`${table} ${src} → ${dst}`);
  if (src !== dst) process.exit(1);
}

async function copyRemote() {
  const source = new Pool({ connectionString: sourceUrl, max: 2 });
  const dest = new Pool({ connectionString: destUrl, max: 2 });
  try {
    for (const table of TABLES) {
      const cols = (await source.query<{ column_name: string; data_type: string }>(
        `SELECT column_name, data_type FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = $1
         ORDER BY ordinal_position`,
        [table],
      )).rows;
      if (!cols.length) {
        console.log(`skip ${table}`);
        continue;
      }
      const quoted = cols.map((col) => `"${col.column_name}"`).join(", ");
      await dest.query(`TRUNCATE ${table} CASCADE`);
      const size = 500;
      let offset = 0;
      let copied = 0;
      for (;;) {
        const rows = await source.query(`SELECT ${quoted} FROM ${table} ORDER BY 1 OFFSET $1 LIMIT $2`, [offset, size]);
        if (!rows.rows.length) break;
        const params: unknown[] = [];
        const values = (rows.rows as Record<string, unknown>[]).map((row) => {
          const slots = cols.map((col) => {
            const value = row[col.column_name] ?? null;
            params.push((col.data_type === "json" || col.data_type === "jsonb") && value != null && typeof value !== "string" ? JSON.stringify(value) : value);
            return `$${params.length}`;
          });
          return `(${slots.join(", ")})`;
        });
        await dest.query(`INSERT INTO ${table} (${quoted}) VALUES ${values.join(", ")}`, params);
        copied += rows.rows.length;
        offset += rows.rows.length;
        if (rows.rows.length < size) break;
      }
      const src = (await source.query<{ n: string }>(`SELECT count(*)::text AS n FROM ${table}`)).rows[0]?.n;
      console.log(`${table} ${src} → ${copied}`);
      if (src !== String(copied)) process.exit(1);
    }
  } finally {
    await source.end();
    await dest.end();
  }
}

async function main() {
  if (isLocal(sourceUrl) && isLocal(destUrl)) {
    for (const table of TABLES) copyLocal(table);
    return;
  }
  await copyRemote();
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
