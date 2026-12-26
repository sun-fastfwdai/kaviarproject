import "server-only";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { poolConfig } from "./pool-config";
import * as schema from "./schema";

// One pool per server instance (kept across dev hot reloads).
const g = globalThis as unknown as { __kaviarPool?: Pool };

const max = process.env.VERCEL ? 5 : Math.max(4, Math.min(12, Number(process.env.ENRICH_DB_POOL || 10) || 10));
const pool = g.__kaviarPool ?? new Pool(poolConfig(process.env.DATABASE_URL ?? "postgres://localhost:5432/kaviar", max));
if (!g.__kaviarPool) pool.on("error", (err) => { console.error("db pool", err.message); });
if (process.env.NODE_ENV !== "production") g.__kaviarPool = pool;

export const db = drizzle(pool, { schema });
export type DB = typeof db;
export { pool, schema };
