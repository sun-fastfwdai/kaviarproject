import "server-only";
import { sql, type SQL } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  FORECAST_CATEGORY_ID,
  RISK_AVERSION,
  SAMPLE_COST_USD,
  UPLOAD_RATE,
  VIDEOS_PER_30D,
  VIDEOS_PER_CREATOR,
  VIEW_MEDIAN_LOG,
} from "./constants";
import { simulate, type Band } from "./simulate";

export type { Band };

export type ForecastGoal = "videos" | "views" | "gmv" | "profit";

export interface ForecastQuery {
  goal: ForecastGoal;
  days: number;
  budgetUsd: number | null;
  gifted: boolean;
  commissionRate: number;
  minFollowers: number | null;
  maxFollowers: number | null;
  sendCap: number;
  sending: ForecastSending;
}

export interface ForecastSending {
  mailboxes: number;
  dailySendLimit: number;
  perDay: number;
  days: number;
}

export interface ForecastRosterCreator {
  creatorId: string;
  username: string;
  nickname: string;
  followers: number | null;
  revenue: number;
  pVideo: number;
  fee: number;
  expectedGmv: number;
  expectedViews: number;
  views30d: number;
}

export interface ForecastCreator {
  username: string;
  nickname: string;
  followers: number | null;
  revenue: number;
  pVideo: number;
  fee: number;
  expectedGmv: number;
  expectedViews: number;
  adSpendPerGmv: number;
  views30d: number;
}

export interface ForecastResult {
  goal: ForecastGoal;
  days: number;
  contacts: number;
  delivering: number;
  videos: number;
  views: number;
  gmv: number;
  cost: number;
  fees: number;
  samples: number;
  ads: number;
  feeQuotes: number;
  commission: number;
  roas: number | null;
  profit: number;
  range: {
    videos: Band;
    views: Band;
    gmv: Band;
    profit: Band;
    nothing: number;
  };
  sample: ForecastCreator[];
  roster: ForecastRosterCreator[];
  /** Creators the budget can buy, before the mailbox send cap. Used for the contact list. */
  budgetRoster: ForecastRosterCreator[];
  sending: ForecastSending;
}

type WalkRow = {
  contacts: number;
  delivering: number;
  views: number;
  gmv: number;
  cost: number;
  fees: number;
  samples: number;
  ads: number;
  commission: number;
  fee_quotes: number;
  sim_p: number[] | null;
  sim_views: number[] | null;
  sim_gmv: number[] | null;
  sim_fee: number[] | null;
  sim_ad: number[] | null;
  sample: ForecastCreator[] | string | null;
  roster: ForecastRosterCreator[] | string | null;
  budget_roster: ForecastRosterCreator[] | string | null;
};

function numbers(value: unknown): number[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) => Number(item));
}

function jsonList<T>(value: T[] | string | null | undefined): T[] {
  if (value == null) return [];
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value) as T[];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return Array.isArray(value) ? value : [];
}

/** True when beauty forecast rows exist for the campaign walk to read. */
export async function forecastDirectoryReady(): Promise<boolean> {
  const result = await db.execute<{ ready: boolean }>(sql`
    SELECT EXISTS (
      SELECT 1
      FROM tiktok_kalodata_creator_forecasts f
      JOIN tiktok_kalodata_creator_categories cat
        ON cat.creator_id = f.creator_id AND cat.category_id = ${FORECAST_CATEGORY_ID}
      WHERE f.flat_fee_expected IS NOT NULL
        AND f.weibull_lambda_days > 0
    ) AS ready
  `);
  return Boolean(result.rows[0]?.ready);
}

/**
 * Greedy pool for one campaign setup. Same walk as Kay: rank the beauty
 * directory, fill the send cap under the budget, then read 10/50/90 from
 * 2,000 runs.
 */
export async function optimizeForecast(query: ForecastQuery): Promise<ForecastResult> {
  const days = Math.min(365, Math.max(1, Math.round(query.days)));
  const cap = Math.max(0, Math.floor(query.sendCap));
  const share = VIDEOS_PER_CREATOR / VIDEOS_PER_30D;
  const commission = Math.min(0.8, Math.max(0, query.commissionRate));
  const payoff =
    query.goal === "views"
      ? sql`views_per_video * ${VIDEOS_PER_CREATOR}::float8`
      : query.goal === "gmv"
        ? sql`gmv_30d * ${share}::float8`
        : query.goal === "profit"
          ? sql`gmv_30d * ${share}::float8 * (1 - ad_spend_per_gmv - ${commission}::float8) - fee`
          : sql`${VIDEOS_PER_CREATOR}::float8`;
  const budget = query.budgetUsd != null && query.budgetUsd > 0 ? query.budgetUsd : null;
  const profitGate = query.goal === "profit" ? sql`objective > 0` : sql`TRUE`;

  const variant = (tag: string, order: SQL) => sql`
    (
      WITH ordered AS (
        SELECT
          *,
          row_number() OVER (
            ORDER BY ${order}
          ) AS rk
        FROM ranked
        WHERE expected_cost > 0
          AND (${profitGate})
      ),
      gated AS (
        SELECT
          *,
          count(*) OVER (ORDER BY rk) AS running_count
        FROM (
          SELECT
            *,
            ${budget}::float8 IS NULL
              OR expected_cost <= ${budget}::float8 - COALESCE(
                sum(expected_cost) OVER (
                  ORDER BY rk ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
                ),
                0
              ) AS fits
          FROM ordered
          WHERE ${budget}::float8 IS NULL OR expected_cost <= ${budget}
        ) affordable
        WHERE fits
      ),
      selected AS (
        SELECT *
        FROM gated
        WHERE running_count <= ${cap}
      )
      SELECT
        ${tag} AS variant,
        (SELECT count(*)::int FROM selected) AS contacts,
        (SELECT COALESCE(sum(adj_objective), 0)::float8 FROM selected) AS adj_total,
        (SELECT COALESCE(sum(p_post), 0)::float8 FROM selected) AS delivering,
        (SELECT COALESCE(sum(expected_views), 0)::float8 FROM selected) AS views,
        (SELECT COALESCE(sum(expected_gmv), 0)::float8 FROM selected) AS gmv,
        (SELECT COALESCE(sum(expected_cost), 0)::float8 FROM selected) AS cost,
        (SELECT COALESCE(sum(expected_fee), 0)::float8 FROM selected) AS fees,
        (SELECT COALESCE(sum(expected_sample), 0)::float8 FROM selected) AS samples,
        (SELECT COALESCE(sum(expected_ad), 0)::float8 FROM selected) AS ads,
        (SELECT COALESCE(sum(expected_commission), 0)::float8 FROM selected) AS commission,
        (SELECT COALESCE(sum(fee), 0)::float8 FROM selected) AS fee_quotes,
        (SELECT COALESCE(array_agg(p_post), '{}')::float8[] FROM selected) AS sim_p,
        (SELECT COALESCE(array_agg(views_if_post), '{}')::float8[] FROM selected) AS sim_views,
        (SELECT COALESCE(array_agg(gmv_if_post), '{}')::float8[] FROM selected) AS sim_gmv,
        (SELECT COALESCE(array_agg(fee), '{}')::float8[] FROM selected) AS sim_fee,
        (SELECT COALESCE(array_agg(ad_spend_per_gmv), '{}')::float8[] FROM selected) AS sim_ad,
        (
          SELECT COALESCE(
            json_agg(
              json_build_object(
                'creatorId', creator_id,
                'username', username,
                'nickname', COALESCE(nickname, ''),
                'followers', followers,
                'revenue', revenue,
                'pVideo', p_post,
                'fee', fee,
                'expectedGmv', expected_gmv,
                'expectedViews', expected_views,
                'views30d', views_30d
              )
              ORDER BY rk
            ),
            '[]'::json
          )
          FROM selected
        ) AS roster,
        (
          SELECT COALESCE(
            json_agg(
              json_build_object(
                'creatorId', creator_id,
                'username', username,
                'nickname', COALESCE(nickname, ''),
                'followers', followers,
                'revenue', revenue,
                'pVideo', p_post,
                'fee', fee,
                'expectedGmv', expected_gmv,
                'expectedViews', expected_views,
                'views30d', views_30d
              )
              ORDER BY rk
            ),
            '[]'::json
          )
          FROM (
            SELECT *
            FROM gated
            ORDER BY rk
            LIMIT 200
          ) budget_pick
        ) AS budget_roster,
        (
          SELECT COALESCE(json_agg(t), '[]'::json)
          FROM (
            SELECT
              username,
              nickname,
              followers,
              revenue::float8 AS revenue,
              p_post::float8 AS "pVideo",
              fee::float8 AS fee,
              expected_gmv::float8 AS "expectedGmv",
              expected_views::float8 AS "expectedViews",
              ad_spend_per_gmv::float8 AS "adSpendPerGmv",
              views_30d::float8 AS "views30d"
            FROM selected
            ORDER BY rk
            LIMIT 5
          ) t
        ) AS sample
    )
  `;

  const valueOrder =
    query.goal === "gmv"
      ? sql`expected_gmv DESC NULLS LAST, creator_id`
      : query.goal === "profit"
        ? sql`objective DESC NULLS LAST, creator_id`
        : sql`adj_objective DESC NULLS LAST, creator_id`;
  const ratioOrder =
    query.goal === "gmv"
      ? sql`(expected_gmv / NULLIF(expected_cost, 0)) DESC NULLS LAST, creator_id`
      : query.goal === "profit"
        ? sql`(objective / NULLIF(expected_cost, 0)) DESC NULLS LAST, creator_id`
        : sql`(adj_objective / NULLIF(expected_cost, 0)) DESC NULLS LAST, creator_id`;
  const pick =
    query.goal === "gmv"
      ? sql`gmv`
      : query.goal === "profit"
        ? sql`(gmv - cost - commission)`
        : sql`adj_total`;

  const rows = await db.transaction(async (tx) => {
    await tx.execute(sql`SET LOCAL max_parallel_workers_per_gather = 0`);
    await tx.execute(sql`SET LOCAL statement_timeout = '240s'`);
    const result = await tx.execute<WalkRow>(sql`
      WITH scored AS (
        SELECT
          f.creator_id,
          c.username,
          c.nickname,
          c.followers,
          LEAST(
            1::float8,
            f.reply_pi::float8 * (
              1 - exp(
                -power(
                  ${days}::float8 / NULLIF(f.weibull_lambda_days::float8, 0),
                  f.weibull_k::float8
                )
              )
            )
          ) AS p_reply,
          CASE
            WHEN COALESCE(c.content_views, 0) <= 0 THEN 0::float8
            ELSE exp(
              ${VIEW_MEDIAN_LOG.intercept}::float8
              + ${VIEW_MEDIAN_LOG.slope}::float8 * ln(
                COALESCE(c.content_views, 0)::float8 / ${VIDEOS_PER_30D}::float8
              )
            )
          END AS views_per_video,
          COALESCE(c.revenue, 0)::float8 AS gmv_30d,
          COALESCE(c.content_views, 0)::float8 AS views_30d,
          COALESCE(f.ad_spend_per_gmv, 0)::float8 AS ad_spend_per_gmv,
          CASE WHEN ${query.gifted} THEN 0::float8 ELSE f.flat_fee_expected::float8 END AS fee
        FROM tiktok_kalodata_creator_forecasts f
        JOIN tiktok_kalodata_creators c ON c.creator_id = f.creator_id
        JOIN tiktok_kalodata_creator_categories cat
          ON cat.creator_id = f.creator_id AND cat.category_id = ${FORECAST_CATEGORY_ID}
        WHERE f.flat_fee_expected IS NOT NULL
          AND f.weibull_lambda_days > 0
          AND (${query.minFollowers}::int IS NULL OR c.followers >= ${query.minFollowers})
          AND (${query.maxFollowers}::int IS NULL OR c.followers < ${query.maxFollowers})
      ),
      valued AS (
        SELECT
          creator_id,
          username,
          nickname,
          followers,
          p_reply,
          gmv_30d AS revenue,
          views_30d,
          fee,
          ad_spend_per_gmv,
          p_reply * ${UPLOAD_RATE}::float8 AS p_post,
          fee * p_reply * ${UPLOAD_RATE}::float8
            + ${SAMPLE_COST_USD}::float8 * p_reply
            + gmv_30d * p_reply * ${UPLOAD_RATE}::float8 * ${share}::float8 * ad_spend_per_gmv AS expected_cost,
          fee * p_reply * ${UPLOAD_RATE}::float8 AS expected_fee,
          ${SAMPLE_COST_USD}::float8 * p_reply AS expected_sample,
          gmv_30d * p_reply * ${UPLOAD_RATE}::float8 * ${share}::float8 * ad_spend_per_gmv AS expected_ad,
          gmv_30d * p_reply * ${UPLOAD_RATE}::float8 * ${share}::float8 * ${commission}::float8 AS expected_commission,
          views_per_video * p_reply * ${UPLOAD_RATE}::float8 * ${VIDEOS_PER_CREATOR}::float8 AS expected_views,
          gmv_30d * p_reply * ${UPLOAD_RATE}::float8 * ${share}::float8 AS expected_gmv,
          views_per_video * ${VIDEOS_PER_CREATOR}::float8 AS views_if_post,
          gmv_30d * ${share}::float8 AS gmv_if_post,
          ${payoff} AS payoff,
          p_reply * ${UPLOAD_RATE}::float8 * (${payoff}) - ${SAMPLE_COST_USD}::float8 * p_reply AS objective
        FROM scored
        WHERE p_reply > 0
      ),
      scale AS (
        SELECT percentile_cont(0.99) WITHIN GROUP (ORDER BY payoff) AS payoff_99
        FROM valued
        WHERE payoff > 0
      ),
      ranked AS (
        SELECT
          v.*,
          v.objective
            - ${RISK_AVERSION}::float8 * v.p_post * (1 - v.p_post) * v.payoff * v.payoff
              / NULLIF(s.payoff_99, 0) AS adj_objective
        FROM valued v
        CROSS JOIN scale s
      ),
      agg AS (
        ${variant("value", valueOrder)}
        UNION ALL
        ${variant("ratio", ratioOrder)}
      )
      SELECT *
      FROM agg
      ORDER BY ${pick} DESC, variant
      LIMIT 1
    `);
    return result.rows;
  });

  const row = rows[0];
  const cost = Number(row?.cost ?? 0);
  const gmv = Number(row?.gmv ?? 0);
  const delivering = Number(row?.delivering ?? 0);
  const views = Number(row?.views ?? 0);
  const fees = Number(row?.fees ?? 0);
  const samples = Number(row?.samples ?? 0);
  const ads = Number(row?.ads ?? 0);
  const commissionPaid = Number(row?.commission ?? 0);
  const feeQuotes = Number(row?.fee_quotes ?? 0);
  const profit = gmv - cost - commissionPaid;
  return {
    goal: query.goal,
    days,
    contacts: Number(row?.contacts ?? 0),
    delivering,
    videos: delivering * VIDEOS_PER_CREATOR,
    views,
    gmv,
    cost,
    fees,
    feeQuotes,
    samples,
    ads,
    commission: commissionPaid,
    roas: ads > 0 ? gmv / ads : null,
    profit,
    range: simulate(
      numbers(row?.sim_p),
      numbers(row?.sim_views),
      numbers(row?.sim_gmv),
      numbers(row?.sim_fee),
      numbers(row?.sim_ad),
      commission,
    ),
    sample: jsonList<ForecastCreator>(row?.sample),
    roster: jsonList<ForecastRosterCreator>(row?.roster),
    budgetRoster: jsonList<ForecastRosterCreator>(row?.budget_roster),
    sending: query.sending,
  };
}
