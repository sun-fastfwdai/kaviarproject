import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "pg";
import { crawlPickQuery } from "../src/lib/creators/page-enrich-pick";

const DB = process.env.DATABASE_URL_TEST ?? "postgres://localhost:5432/kaviar_test";
const tag = `pick${Date.now().toString(36)}`;
const jobId = "11111111-1111-4111-8111-111111111111";

describe("crawlPickQuery", () => {
  it("asks Postgres for the next unfinished crawl accounts in one limited query", () => {
    const query = crawlPickQuery({ emailOnly: true, enriched: "no", before: null, skipFailedSince: "2026-12-24T13:51:32.000Z" }, 16, "TRUE");
    expect(query.text).toMatch(/LIMIT \$2/);
    expect(query.text).not.toMatch(/LIMIT 80/);
    expect(query.params).toEqual(["2026-12-24T13:51:32.000Z", 16]);
    expect(query.text).toContain("ORDER BY a.followers DESC, a.username");
  });
});

describe("crawl pick against Postgres", () => {
  let client: Client | null = null;

  beforeAll(async () => {
    const next = new Client({ connectionString: DB });
    try {
      await next.connect();
      client = next;
    } catch {
      client = null;
      return;
    }
    await client.query(`DELETE FROM creator_page_enrich_claims WHERE username LIKE $1`, [`${tag}%`]);
    await client.query(`DELETE FROM creator_page_profiles WHERE creator_id LIKE $1 OR creator_id LIKE $2`, [`${tag}%`, `${tag}id%`]);
    await client.query(`DELETE FROM tiktok_kalodata_creators WHERE username LIKE $1`, [`${tag}%`]);
    await client.query(`DELETE FROM tiktok_accounts WHERE username LIKE $1`, [`${tag}%`]);
    await client.query(
      `INSERT INTO tiktok_accounts (username, name, email, followers) VALUES
        ($1, 'Done High', 'done@example.com', 2147483000),
        ($2, 'Open High', 'open@example.com', 2147482999),
        ($3, 'Kalodata High', 'kalo@example.com', 2147482998),
        ($4, 'Claimed High', 'claim@example.com', 2147482997),
        ($5, 'No Email', NULL, 2147482996),
        ($6, 'Empty Tags', 'empty@example.com', 2147482995)`,
      [`${tag}done`, `${tag}open`, `${tag}kalo`, `${tag}claim`, `${tag}noemail`, `${tag}empty`],
    );
    await client.query(
      `INSERT INTO creator_page_profiles (creator_id, videos_seen, tags, keywords, pulled_at, labeled_at)
       VALUES
        ($1, 8, ARRAY['shop'], ARRAY['shop'], NOW(), NOW()),
        ($2, 8, ARRAY[]::text[], ARRAY['shop'], NOW() - interval '2 days', NOW() - interval '2 days')`,
      [`${tag}done`, `${tag}empty`],
    );
    await client.query(
      `INSERT INTO tiktok_kalodata_creators (creator_id, username, source_range, first_range, last_range)
       VALUES ($1, $2, 'last30Day', 'last30Day', 'last30Day')`,
      [`${tag}idkalo`, `${tag}kalo`],
    );
    await client.query(
      `INSERT INTO creator_page_profiles (creator_id, videos_seen, tags, keywords, pulled_at, labeled_at)
       VALUES ($1, 6, ARRAY['face'], ARRAY['face'], NOW(), NOW())`,
      [`${tag}idkalo`],
    );
    await client.query(
      `INSERT INTO creator_page_enrich_claims (job_id, creator_id, username) VALUES ($1, $2, $2)`,
      [jobId, `${tag}claim`],
    );
  });

  afterAll(async () => {
    if (!client) return;
    await client.query(`DELETE FROM creator_page_enrich_claims WHERE username LIKE $1`, [`${tag}%`]);
    await client.query(`DELETE FROM creator_page_profiles WHERE creator_id LIKE $1 OR creator_id LIKE $2`, [`${tag}%`, `${tag}id%`]);
    await client.query(`DELETE FROM tiktok_kalodata_creators WHERE username LIKE $1`, [`${tag}%`]);
    await client.query(`DELETE FROM tiktok_accounts WHERE username LIKE $1`, [`${tag}%`]);
    await client.end();
  });

  it("skips finished, claimed, and already-mapped crawl accounts without paging from the top", async () => {
    if (!client) return;
    const claims = `NOT EXISTS (SELECT 1 FROM creator_page_enrich_claims c WHERE c.username = a.username AND c.claimed_at > NOW() - interval '10 minutes')`;
    const query = crawlPickQuery({ emailOnly: true, enriched: "no", before: null, skipFailedSince: new Date(Date.now() - 60_000).toISOString() }, 8, claims);
    const rows = await client.query<{ username: string; creatorId: string }>(query.text, query.params);
    const ours = rows.rows.filter((row) => row.username.startsWith(tag));
    expect(ours.map((row) => row.username)).toEqual([`${tag}open`, `${tag}empty`]);
    expect(ours.find((row) => row.username === `${tag}open`)?.creatorId).toBe(`${tag}open`);
  });
});
