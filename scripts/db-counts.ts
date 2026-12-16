/**
 * npm run db:counts
 * How many rows each table holds, and when the newest one was added. Reads only, inside a read-only transaction. It prints counts and
 * dates and nothing else: the GitHub run that uses it has a public log, so no names, emails or connection details may appear here.
 */
import { Pool } from "pg";

async function main() {
  if (!process.env.DATABASE_URL) throw new Error("Missing DATABASE_URL");
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 20_000 });
  const c = await pool.connect();
  try {
    await c.query("begin transaction read only");
    const tables = (await c.query<{ name: string; dated: boolean }>(
      `select t.table_name as name, exists (select 1 from information_schema.columns k where k.table_schema = 'public' and k.table_name = t.table_name and k.column_name = 'created_at') as dated
       from information_schema.tables t where t.table_schema = 'public' and t.table_type = 'BASE TABLE' order by 1`)).rows;
    let filled = 0;
    for (const t of tables) {
      const name = `"${t.name.replaceAll('"', '""')}"`;
      const { n, newest } = (await c.query<{ n: number; newest: Date | null }>(`select count(*)::int as n, ${t.dated ? "max(created_at)" : "null"} as newest from ${name}`)).rows[0];
      if (!n) continue;
      filled++;
      console.log(`${t.name.padEnd(32)} ${String(n).padStart(7)}${newest ? `   newest ${new Date(newest).toISOString().slice(0, 16)}` : ""}`);
    }
    console.log(`${filled} of ${tables.length} tables hold rows`);
  } finally {
    await c.query("rollback").catch(() => {});
    c.release();
    await pool.end();
  }
}
main().catch((e: { code?: string }) => {
  console.error(`Could not read the database${e.code ? ` (${e.code})` : ""}.`); // never the message: it can name the host
  process.exit(1);
});
