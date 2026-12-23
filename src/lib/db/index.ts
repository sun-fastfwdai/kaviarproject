import "server-only";
import { drizzle } from "drizzle-orm/node-postgres";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Pool, type PoolConfig } from "pg";
import * as schema from "./schema";

// One pool per server instance (kept across dev hot reloads).
const g = globalThis as unknown as { __kaviarPool?: Pool };
/** sslrootcert=<file> → verified TLS with that CA (Supabase's root), resolved from the app root on any host. */
function config(): PoolConfig {
  const url = new URL(process.env.DATABASE_URL ?? "postgres://localhost:5432/kaviar");
  const ca = url.searchParams.get("sslrootcert");
  // Serverless instances share one process. One connection keeps a warm isolate from holding several pooler backends.
  const max = process.env.VERCEL ? 1 : Math.max(4, Number(process.env.ENRICH_DB_POOL || 10) || 10);
  const connectionTimeoutMillis = process.env.VERCEL ? 10_000 : 20_000;
  if (!ca) return { connectionString: url.toString(), max, connectionTimeoutMillis };
  url.searchParams.delete("sslrootcert");
  url.searchParams.delete("sslmode");
  return { connectionString: url.toString(), max, connectionTimeoutMillis, ssl: { ca: readFileSync(join(process.cwd(), ca), "utf8"), rejectUnauthorized: true } };
}

const pool = g.__kaviarPool ?? new Pool(config());
if (process.env.NODE_ENV !== "production") g.__kaviarPool = pool;

export const db = drizzle(pool, { schema });
export type DB = typeof db;
export { pool, schema };
