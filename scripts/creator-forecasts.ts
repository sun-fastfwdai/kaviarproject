/**
 * Fill tiktok_kalodata_creator_forecasts for one Kalodata category.
 *
 * Uses the same fee curve and reply prior as the campaign forecast module.
 * Writes only to Kaviar's DATABASE_URL. If every existing row already carries
 * the current model version and fee basis, the fill is skipped.
 *
 *   npx tsx --env-file-if-exists=.env.local scripts/creator-forecasts.ts --category 601450
 */
import { Pool } from "pg";
import {
  AD_SPEND_PER_GMV,
  FEE_BASIS,
  FOLLOWER_FEE_KNOTS,
  feeQuote,
  followerFee,
  followerFeeSql,
  gmvFee,
  gmvFeeSql,
} from "../src/lib/creators/forecast/fee";
import {
  F1,
  F7,
  F28,
  MODEL,
  REPLY_7D_BASE,
  WEIBULL_K,
  WEIBULL_LAMBDA,
  replyQuote,
  sqlNumber,
} from "../src/lib/creators/forecast/reply";

function databaseUrl() {
  if (!process.env.CRAWL_DATABASE_URL) throw new Error("CRAWL_DATABASE_URL is unset.");
  return process.env.CRAWL_DATABASE_URL;
}

function targetOf(url: string) {
  const parsed = new URL(url);
  const database = parsed.pathname.replace(/^\//, "") || "(server default)";
  return { database, label: `${parsed.host}/${database}` };
}

function categoryArg() {
  const index = process.argv.indexOf("--category");
  const value = index === -1 ? "601450" : process.argv[index + 1] || "";
  if (!/^\d+$/.test(value)) throw new Error("--category needs a numeric category id.");
  return value;
}

async function main() {
  if (Math.abs(F1 - 0.47) > 1e-9 || Math.abs(F7 - 0.91) > 1e-9) {
    throw new Error(`Weibull prior drifted: F1 ${F1} F7 ${F7}`);
  }
  for (const [followers, fee] of FOLLOWER_FEE_KNOTS) {
    const got = followerFee(followers);
    if (Math.abs(got - fee) > 0.05) {
      throw new Error(`follower fee at ${followers} is ${got}, expected ${fee}`);
    }
  }
  const gmvChecks: Array<[number, number]> = [
    [0, 20],
    [5_000, 20],
    [10_000, 35],
    [25_000, 44],
    [50_000, 62],
    [270_000, 167],
    [1_000_000, 360],
  ];
  for (const [gmv, fee] of gmvChecks) {
    const got = gmvFee(gmv);
    if (Math.abs(got - fee) > 1) {
      throw new Error(`GMV fee at ${gmv} is ${got}, expected ${fee}`);
    }
  }
  const lowGmv = feeQuote(0, 80_000);
  if (lowGmv.typical !== Math.round(followerFee(80_000))) {
    throw new Error(`low-GMV quote drifted: ${JSON.stringify(lowGmv)}`);
  }
  const highGmv = feeQuote(270_000, 1_000);
  if (highGmv.typical !== Math.round(gmvFee(270_000))) {
    throw new Error(`high-GMV quote drifted: ${JSON.stringify(highGmv)}`);
  }
  const replyProbe = replyQuote(0, 5_000);
  if (Math.abs(replyProbe.p7 - 0.0144) > 1e-9 || Math.abs(replyProbe.pi - 0.0144 / 0.91) > 1e-9) {
    throw new Error(`reply quote drifted: ${JSON.stringify(replyProbe)}`);
  }

  const url = databaseUrl();
  const target = targetOf(url);
  if (target.database === "creator_test") {
    throw new Error(`Refusing Kay's creator_test database: ${target.label}`);
  }
  console.log(`database ${target.label}`);
  const categoryId = categoryArg();
  const pool = new Pool({ connectionString: url });
  const client = await pool.connect();
  try {
    const current = await client.query<{ n: number; stale: boolean }>(
      `SELECT
         (SELECT count(*)::int FROM tiktok_kalodata_creator_forecasts) AS n,
         EXISTS (
           SELECT 1
           FROM tiktok_kalodata_creators c
           JOIN tiktok_kalodata_creator_categories cat
             ON cat.creator_id = c.creator_id AND cat.category_id = $1
           LEFT JOIN tiktok_kalodata_creator_forecasts f ON f.creator_id = c.creator_id
           WHERE c.level BETWEEN 0 AND 7
             AND (
               f.creator_id IS NULL
               OR f.model_version <> $2
               OR f.flat_fee_basis <> $3
               OR f.flat_fee_expected IS NULL
             )
         ) AS stale`,
      [categoryId, MODEL, FEE_BASIS],
    );
    const { n, stale } = current.rows[0];
    if (n > 0 && !stale) {
      console.log(JSON.stringify({ skipped: true, rows: n, model: MODEL, fee: FEE_BASIS }));
      return;
    }

    const insertSql = `
      INSERT INTO tiktok_kalodata_creator_forecasts (
        creator_id, model_version, revenue, revenue_bucket, followers, revenue_growth_rate, level,
        reply_pi, weibull_k, weibull_lambda_days, reply_1d, reply_7d, reply_28d,
        flat_fee_expected, flat_fee_basis, computed_at
      )
      SELECT c.creator_id, '${MODEL}', c.revenue, 'L' || c.level::text, c.followers, c.revenue_growth_rate, c.level,
             LEAST(1, src.p7 / 0.91), ${sqlNumber(WEIBULL_K)}, ${sqlNumber(WEIBULL_LAMBDA)},
             LEAST(1, src.p7 / 0.91) * ${sqlNumber(F1)},
             LEAST(1, src.p7 / 0.91) * ${sqlNumber(F7)},
             LEAST(1, src.p7 / 0.91) * ${sqlNumber(F28)},
             0,
             '', NOW()
      FROM tiktok_kalodata_creators c
      JOIN tiktok_kalodata_creator_categories cat
        ON cat.creator_id = c.creator_id AND cat.category_id = '${categoryId}'
      JOIN LATERAL (
        SELECT LEAST(1::numeric,
          (ARRAY[${REPLY_7D_BASE.join(", ")}])[c.level + 1]
          * CASE
              WHEN c.followers IS NULL OR c.followers < 10000 THEN 1.20
              WHEN c.followers < 50000 THEN 1.00
              WHEN c.followers < 100000 THEN 0.90
              WHEN c.followers < 500000 THEN 0.75
              WHEN c.followers < 1000000 THEN 0.60
              ELSE 0.45
            END
        ) AS p7
      ) src ON TRUE
      WHERE c.level BETWEEN 0 AND 7
      ON CONFLICT (creator_id) DO UPDATE SET
        model_version = EXCLUDED.model_version,
        revenue = EXCLUDED.revenue,
        revenue_bucket = EXCLUDED.revenue_bucket,
        followers = EXCLUDED.followers,
        revenue_growth_rate = EXCLUDED.revenue_growth_rate,
        level = EXCLUDED.level,
        reply_pi = EXCLUDED.reply_pi,
        weibull_k = EXCLUDED.weibull_k,
        weibull_lambda_days = EXCLUDED.weibull_lambda_days,
        reply_1d = EXCLUDED.reply_1d,
        reply_7d = EXCLUDED.reply_7d,
        reply_28d = EXCLUDED.reply_28d,
        flat_fee_expected = EXCLUDED.flat_fee_expected,
        flat_fee_basis = EXCLUDED.flat_fee_basis,
        computed_at = NOW()
    `;
    const priceSql = `
      UPDATE tiktok_kalodata_creator_forecasts f
      SET flat_fee_expected = ROUND(src.est),
          flat_fee_p25 = GREATEST(20, ROUND(src.est * 0.6)),
          flat_fee_p75 = ROUND(src.est * 2),
          flat_fee_basis = '${FEE_BASIS}',
          ad_spend_per_gmv = (ARRAY[${AD_SPEND_PER_GMV.join(", ")}])[src.level + 1],
          computed_at = NOW()
      FROM (
        SELECT c.creator_id, c.level,
          GREATEST(
            (${followerFeeSql("c.followers")})::numeric,
            (${gmvFeeSql("c.revenue")})::numeric
          ) AS est
        FROM tiktok_kalodata_creators c
        JOIN tiktok_kalodata_creator_categories cat
          ON cat.creator_id = c.creator_id AND cat.category_id = '${categoryId}'
        WHERE c.level BETWEEN 0 AND 7
      ) src
      WHERE f.creator_id = src.creator_id
    `;
    await client.query("BEGIN");
    try {
      const written = await client.query(insertSql);
      const priced = await client.query(priceSql);
      await client.query("COMMIT");
      const tiers = await client.query(`
        SELECT f.level,
          count(*)::int AS creators,
          round(min(f.flat_fee_expected)::numeric, 0) AS min_ask,
          round(percentile_cont(0.5) WITHIN GROUP (ORDER BY f.flat_fee_expected)::numeric, 0) AS median_ask,
          round(max(f.flat_fee_expected)::numeric, 0) AS max_ask,
          round(min(f.reply_7d)::numeric, 4) AS min_reply_7d,
          round(max(f.reply_7d)::numeric, 4) AS max_reply_7d
        FROM tiktok_kalodata_creator_forecasts f
        JOIN tiktok_kalodata_creator_categories cat
          ON cat.creator_id = f.creator_id AND cat.category_id = '${categoryId}'
        WHERE f.flat_fee_basis = '${FEE_BASIS}'
        GROUP BY f.level
        ORDER BY f.level
      `);
      console.log(JSON.stringify({
        category: categoryId,
        written: written.rowCount,
        priced: priced.rowCount,
        k: Number(WEIBULL_K.toFixed(4)),
        lambda_days: Number(WEIBULL_LAMBDA.toFixed(4)),
        tiers: tiers.rows,
      }));
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    }
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
