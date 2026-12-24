/**
 * Copy finished crawl and enrich rows from CRAWL_DATABASE_URL into DATABASE_URL.
 *
 *   npx tsx --conditions=react-server scripts/publish-creator-catalog.ts
 *
 * The web app reads the published copy. Crawl workers never write DATABASE_URL.
 */
import { Pool } from "pg";

const TABLES: { name: string; key: string[]; watermark?: string }[] = [
  { name: "tiktok_accounts", key: ["username"], watermark: "updated_at" },
  { name: "tiktok_kalodata_creators", key: ["creator_id"], watermark: "updated_at" },
  { name: "tiktok_kalodata_creator_categories", key: ["creator_id", "category_id"] },
  { name: "tiktok_kalodata_creator_forecasts", key: ["creator_id"] },
  { name: "tiktok_kalodata_stats", key: ["creator_id", "category_id", "date_range"] },
  { name: "creator_page_profiles", key: ["creator_id"], watermark: "pulled_at" },
  { name: "creator_page_videos", key: ["creator_id", "video_id"] },
  { name: "creator_page_enrich_jobs", key: ["id"], watermark: "updated_at" },
];

function need(name: string) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is unset.`);
  return value;
}

async function columns(pool: Pool, table: string) {
  const rows = await pool.query<{ column_name: string; data_type: string }>(
    `SELECT column_name, data_type FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = $1
     ORDER BY ordinal_position`,
    [table],
  );
  return rows.rows;
}

function encode(value: unknown, dataType: string) {
  if (value == null) return null;
  if ((dataType === "json" || dataType === "jsonb") && typeof value !== "string") return JSON.stringify(value);
  return value;
}

async function watermark(app: Pool, table: string) {
  const row = await app.query<{ watermark: Date | null }>(
    `SELECT watermark FROM creator_catalog_publish WHERE table_name = $1`,
    [table],
  );
  return row.rows[0]?.watermark ?? null;
}

async function saveWatermark(app: Pool, table: string, value: Date | null) {
  await app.query(
    `INSERT INTO creator_catalog_publish (table_name, watermark, published_at)
     VALUES ($1, $2, NOW())
     ON CONFLICT (table_name) DO UPDATE SET watermark = EXCLUDED.watermark, published_at = NOW()`,
    [table, value],
  );
}

async function upsert(app: Pool, table: string, cols: { column_name: string; data_type: string }[], key: string[], rows: Record<string, unknown>[]) {
  if (!rows.length) return;
  const quoted = cols.map((col) => `"${col.column_name}"`).join(", ");
  const updates = cols.filter((col) => !key.includes(col.column_name)).map((col) => `"${col.column_name}" = EXCLUDED."${col.column_name}"`).join(", ");
  const conflict = key.map((col) => `"${col}"`).join(", ");
  const size = 200;
  for (let i = 0; i < rows.length; i += size) {
    const chunk = rows.slice(i, i + size);
    const params: unknown[] = [];
    const values = chunk.map((row) => {
      const slots = cols.map((col) => {
        params.push(encode(row[col.column_name], col.data_type));
        return `$${params.length}`;
      });
      return `(${slots.join(", ")})`;
    });
    await app.query(
      updates
        ? `INSERT INTO ${table} (${quoted}) VALUES ${values.join(", ")}
           ON CONFLICT (${conflict}) DO UPDATE SET ${updates}`
        : `INSERT INTO ${table} (${quoted}) VALUES ${values.join(", ")}
           ON CONFLICT (${conflict}) DO NOTHING`,
      params,
    );
  }
}

async function publishQuery(crawl: Pool, app: Pool, table: string, cols: { column_name: string; data_type: string }[], key: string[], sql: string, params: unknown[] = []) {
  const selected = await crawl.query(sql, params);
  await upsert(app, table, cols, key, selected.rows as Record<string, unknown>[]);
  return selected.rows.length;
}

let publishing = false;
let crawlPool: Pool | null = null;
let appPool: Pool | null = null;

function crawl() {
  crawlPool ??= new Pool({ connectionString: need("CRAWL_DATABASE_URL"), max: 2 });
  return crawlPool;
}

function app() {
  appPool ??= new Pool({ connectionString: need("DATABASE_URL"), max: 2 });
  return appPool;
}

async function latestWatermark(pool: Pool, table: string, column: string) {
  const row = await pool.query<{ at: Date | null }>(`SELECT max(${column}) AS at FROM ${table}`);
  return row.rows[0]?.at ?? null;
}

export async function publishCreatorCatalog() {
  if (publishing) return;
  publishing = true;
  try {
    const crawlDb = crawl();
    const appDb = app();
    let creatorsMoved = false;
    let profilesMoved = false;
    for (const table of TABLES) {
      const cols = await columns(crawlDb, table.name);
      if (!cols.length) continue;
      if (table.name === "creator_page_videos") {
        const videoMark = await watermark(appDb, table.name);
        const since = videoMark ? await watermark(appDb, "creator_page_profiles") : null;
        if (!videoMark) {
          const crawlCount = (await crawlDb.query<{ n: string }>(`SELECT count(*)::text AS n FROM ${table.name}`)).rows[0]?.n ?? "0";
          const appCount = (await appDb.query<{ n: string }>(`SELECT count(*)::text AS n FROM ${table.name}`)).rows[0]?.n ?? "0";
          if (crawlCount === appCount) {
            await saveWatermark(appDb, table.name, new Date());
            console.log(`${table.name} already matches ${crawlCount}`);
            continue;
          }
        }
        if (since) {
          const latest = await latestWatermark(crawlDb, "creator_page_profiles", "pulled_at");
          if (latest && latest <= since) {
            await saveWatermark(appDb, table.name, new Date());
            continue;
          }
          await publishQuery(
            crawlDb,
            appDb,
            table.name,
            cols,
            table.key,
            `SELECT v.* FROM creator_page_videos v
             JOIN creator_page_profiles p ON p.creator_id = v.creator_id
             WHERE p.pulled_at IS NOT NULL AND p.pulled_at > $1`,
            [since],
          );
        } else {
          await publishQuery(crawlDb, appDb, table.name, cols, table.key, `SELECT * FROM ${table.name}`);
        }
        await saveWatermark(appDb, table.name, new Date());
        continue;
      }
      if (!table.watermark) {
        const already = await watermark(appDb, table.name);
        if (already && !creatorsMoved && !profilesMoved) continue;
        if (!already) {
          const crawlCount = (await crawlDb.query<{ n: string }>(`SELECT count(*)::text AS n FROM ${table.name}`)).rows[0]?.n ?? "0";
          const appCount = (await appDb.query<{ n: string }>(`SELECT count(*)::text AS n FROM ${table.name}`)).rows[0]?.n ?? "0";
          if (crawlCount === appCount) {
            await saveWatermark(appDb, table.name, new Date());
            console.log(`${table.name} already matches ${crawlCount}`);
            continue;
          }
        }
        await publishQuery(crawlDb, appDb, table.name, cols, table.key, `SELECT * FROM ${table.name}`);
        await saveWatermark(appDb, table.name, new Date());
        continue;
      }
      const since = await watermark(appDb, table.name);
      if (!since) {
        const crawlCount = (await crawlDb.query<{ n: string }>(`SELECT count(*)::text AS n FROM ${table.name}`)).rows[0]?.n ?? "0";
        const appCount = (await appDb.query<{ n: string }>(`SELECT count(*)::text AS n FROM ${table.name}`)).rows[0]?.n ?? "0";
        if (crawlCount === appCount) {
          const latest = await latestWatermark(crawlDb, table.name, table.watermark);
          await saveWatermark(appDb, table.name, latest ?? new Date());
          console.log(`${table.name} already matches ${crawlCount}`);
          continue;
        }
      }
      const latest = table.watermark ? await latestWatermark(crawlDb, table.name, table.watermark) : null;
      if (since && latest && latest <= since) continue;
      const count = since
        ? await publishQuery(crawlDb, appDb, table.name, cols, table.key, `SELECT * FROM ${table.name} WHERE ${table.watermark} IS NOT NULL AND ${table.watermark} > $1`, [since])
        : await publishQuery(crawlDb, appDb, table.name, cols, table.key, `SELECT * FROM ${table.name}`);
      if (table.name === "tiktok_kalodata_creators" && count) creatorsMoved = true;
      if (table.name === "creator_page_profiles" && count) profilesMoved = true;
      await saveWatermark(appDb, table.name, latest ?? since);
    }
  } finally {
    publishing = false;
  }
}

const invoked = process.argv[1]?.includes("publish-creator-catalog");
if (invoked) {
  publishCreatorCatalog().then(async () => {
    console.log("Published creator catalog");
    await crawlPool?.end();
    await appPool?.end();
  }).catch(async (err) => {
    console.error(err instanceof Error ? err.message : err);
    await crawlPool?.end();
    await appPool?.end();
    process.exit(1);
  });
}
