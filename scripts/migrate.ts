import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";

/**
 * The migrator only runs migrations stamped later than the newest one a database has already run. One stamped earlier (written on
 * another branch, merged afterwards) is passed over without a word. These were passed over on production and are repeated, guarded, by
 * the migration named beside them. Anything else that was passed over is run here, then recorded, so dev and production end on the same
 * schema as a database that applied the journal in order.
 */
const REPEATED: Record<string, string> = {
  "0030_mail_receive": "0034_campaign_catchup",
  "0031_campaign_workflow": "0034_campaign_catchup",
  "0032_campaign_form": "0034_campaign_catchup",
  "0033_gateway": "0034_campaign_catchup",
  "0034_google_login": "0035_google_login_catchup",
};

type Entry = { tag: string; when: number };
const journal = () => (JSON.parse(readFileSync("./drizzle/meta/_journal.json", "utf8")) as { entries: Entry[] }).entries;
const hash = (tag: string) => createHash("sha256").update(readFileSync(`./drizzle/${tag}.sql`).toString()).digest("hex");
const covered = (ran: Set<string>, tag: string) => ran.has(hash(tag)) || Boolean(REPEATED[tag] && ran.has(hash(REPEATED[tag])));

// A skipped migration is often already partly there: a later migration, or a catch-up run by hand, made the column or table.
const ALREADY = new Set(["42701", "42P07", "42710"]);

/** Run a migration the timestamp check skipped, and record it the same way the migrator would have. */
async function applySkipped(pool: Pool, entry: Entry) {
  const file = readFileSync(`./drizzle/${entry.tag}.sql`, "utf8");
  const statements = file.split("--> statement-breakpoint").map((s) => s.trim()).filter(Boolean);
  const client = await pool.connect();
  try {
    await client.query("begin");
    for (const statement of statements) {
      await client.query("savepoint stmt");
      try {
        await client.query(statement);
        await client.query("release savepoint stmt");
      } catch (e) {
        await client.query("rollback to savepoint stmt");
        const code = (e as { code?: string }).code;
        if (!code || !ALREADY.has(code)) throw e;
      }
    }
    await client.query(`insert into drizzle.__drizzle_migrations (hash, created_at) values ($1, $2)`, [hash(entry.tag), entry.when]);
    await client.query("commit");
  } catch (e) {
    await client.query("rollback");
    throw e;
  } finally {
    client.release();
  }
  console.log(`Applied ${entry.tag}, which the timestamp check had skipped.`);
}

async function main() {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  await migrate(drizzle(pool), { migrationsFolder: "./drizzle" });
  const applied = async () => new Set((await pool.query<{ hash: string }>("select hash from drizzle.__drizzle_migrations")).rows.map((r) => r.hash));
  let ran = await applied();
  for (const entry of journal()) {
    if (covered(ran, entry.tag)) continue;
    await applySkipped(pool, entry);
    ran = await applied();
  }
  const missed = journal().filter((e) => !covered(ran, e.tag));
  await pool.end();
  if (missed.length) {
    console.error(`Not applied: ${missed.map((e) => e.tag).join(", ")}.`);
    process.exit(1);
  }
  console.log("Migrations applied");
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
