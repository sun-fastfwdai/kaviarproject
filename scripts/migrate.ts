import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";

/**
 * The migrator only runs migrations stamped later than the newest one a database has already run. One stamped earlier (written on
 * another branch, merged afterwards) is passed over without a word. These were passed over on production and are repeated, guarded, by
 * the migration named beside them.
 */
const REPEATED: Record<string, string> = {
  "0030_mail_receive": "0034_campaign_catchup",
  "0031_campaign_workflow": "0034_campaign_catchup",
  "0032_campaign_form": "0034_campaign_catchup",
  "0033_gateway": "0034_campaign_catchup",
  "0034_google_login": "0035_google_login_catchup",
};

async function main() {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  await migrate(drizzle(pool), { migrationsFolder: "./drizzle" });
  // Anything in the list that this database still has no record of was passed over: say so and fail, so it is never missed quietly.
  const ran = new Set((await pool.query<{ hash: string }>("select hash from drizzle.__drizzle_migrations")).rows.map((r) => r.hash));
  const list = (JSON.parse(readFileSync("./drizzle/meta/_journal.json", "utf8")) as { entries: { tag: string }[] }).entries;
  const hash = (tag: string) => createHash("sha256").update(readFileSync(`./drizzle/${tag}.sql`).toString()).digest("hex");
  const missed = list.filter((e) => !ran.has(hash(e.tag)) && !(REPEATED[e.tag] && ran.has(hash(REPEATED[e.tag]))));
  await pool.end();
  if (missed.length) {
    console.error(`Not applied: ${missed.map((e) => e.tag).join(", ")}.`);
    console.error("Each is stamped earlier than a migration this database has already run, so the migrator passed over it.");
    console.error("Add a new migration, stamped after every existing one, that repeats it with each step guarded (see 0034_campaign_catchup.sql).");
    process.exit(1);
  }
  console.log("Migrations applied");
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
