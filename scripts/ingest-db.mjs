/**
 * Postgres access for the Kalodata and TikHub ingest scripts.
 * Scripts keep the tagged-query style they used with Prisma; this talks to
 * Kaviar's CRAWL_DATABASE_URL through `pg`.
 */
import { existsSync, readFileSync } from "node:fs";
import pg from "pg";

export function loadRootEnv(root) {
  for (const filename of [".env.local", ".env"]) {
    const path = `${root}/${filename}`;
    if (!existsSync(path)) continue;
    for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
      const match = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
      if (!match || line.trim().startsWith("#")) continue;
      const [, key, raw] = match;
      if (process.env[key] !== undefined) continue;
      process.env[key] = raw.replace(/^["']|["']$/g, "");
    }
  }
}

export function databaseUrl() {
  if (!process.env.CRAWL_DATABASE_URL) throw new Error("CRAWL_DATABASE_URL is unset.");
  return process.env.CRAWL_DATABASE_URL;
}

export function targetOf(url) {
  const parsed = new URL(url);
  const database = parsed.pathname.replace(/^\//, "") || "(server default)";
  return {
    host: parsed.host,
    database,
    local: parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1",
    label: `${parsed.host}/${database}`,
  };
}

class Sql {
  constructor(strings, values) {
    this.strings = strings;
    this.values = values;
  }
}

class Join {
  constructor(items, separator) {
    this.items = items;
    this.separator = separator;
  }
}

function isSql(value) {
  return value instanceof Sql;
}
function isJoin(value) {
  return value instanceof Join;
}

function compile(strings, values, params) {
  let text = "";
  for (let i = 0; i < strings.length; i++) {
    text += strings[i];
    if (i >= values.length) continue;
    text += emit(values[i], params);
  }
  return text;
}

function emit(value, params) {
  if (isSql(value)) return compile(value.strings, value.values, params);
  if (isJoin(value)) {
    if (!value.items.length) return "";
    return value.items.map((item) => emit(item, params)).join(value.separator);
  }
  params.push(value);
  return `$${params.length}`;
}

function tagged(strings, values) {
  const params = [];
  const text = compile(strings, values, params);
  return { text, params };
}

export const Prisma = {
  sql(strings, ...values) {
    return new Sql(strings, values);
  },
  join(items, separator = ",") {
    return new Join(items, separator);
  },
  empty: new Sql([""], []),
};

export class PrismaClient {
  constructor(options = {}) {
    const url = options.datasources?.db?.url || databaseUrl();
    this.pool = new pg.Pool({ connectionString: url, max: 4 });
  }

  async $queryRaw(strings, ...values) {
    const query = Array.isArray(strings) ? tagged(strings, values) : tagged(strings.strings, strings.values);
    const result = await this.pool.query(query.text, query.params);
    return result.rows;
  }

  async $executeRaw(strings, ...values) {
    const query = Array.isArray(strings) ? tagged(strings, values) : tagged(strings.strings, strings.values);
    const result = await this.pool.query(query.text, query.params);
    return result.rowCount ?? 0;
  }

  async $queryRawUnsafe(sql, ...params) {
    const result = await this.pool.query(sql, params);
    return result.rows;
  }

  async $executeRawUnsafe(sql, ...params) {
    const result = await this.pool.query(sql, params);
    return result.rowCount ?? 0;
  }

  async $transaction(arg) {
    if (typeof arg === "function") return arg(this);
    const out = [];
    for (const item of arg) out.push(await item);
    return out;
  }

  async $disconnect() {
    await this.pool.end();
  }
}
