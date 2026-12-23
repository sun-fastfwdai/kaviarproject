export const FEE_BASIS = "gmv_follower_curve_max_v2";

// Log-spaced follower quotes for one shoppable video. The curve is an initial
// market sketch, not a regression of closed deals. Outside 100…1M it holds the
// end quote, except past 1M where the last segment's slope continues.
export const FOLLOWER_FEE_KNOTS: ReadonlyArray<readonly [number, number]> = [
  [100, 27],
  [300, 32],
  [1_000, 42],
  [3_000, 58],
  [10_000, 90],
  [30_000, 141],
  [100_000, 241],
  [300_000, 403],
  [500_000, 515],
  [1_000_000, 720],
];

export const GMV_FEE_EXPONENT = 0.588;

// Ad spend per dollar of GMV, by GMV tier. From the video-rank sample of
// 12,760 ad videos: ad spend is the video's ad GMV divided by its ROAS, and
// the ratio is total ad spend divided by total video GMV. Capped ROAS (20),
// videos under $10, and per-bin log-ROAS outliers were dropped first.
//
// The sample's own ratios run L1 0.3656 to L4 0.3164. Tiers above L1 looked
// low for planning, so each tier is scaled by the ROAS uplift in
// scripts/roas_tier_mc.py (L1 ×1.05, L2 ×1.10, L3 ×1.15, L4+ ×1.20). Ad spend
// moves the other way: 0.3656 / 1.05 = 0.3482.
//
// L0 has no videos, so it uses L1. L5 is two creators and L6 and L7 have none,
// so they use L4.
export const AD_SPEND_PER_GMV = [0.3482, 0.3482, 0.3244, 0.2964, 0.2636, 0.2636, 0.2636, 0.2636];

function logLerp(n: number, a: number, fa: number, b: number, fb: number): number {
  const t = Math.log(n / a) / Math.log(b / a);
  return Math.exp(Math.log(fa) + t * Math.log(fb / fa));
}

/** Flat fee implied by reach. Knots are exact. Between them the quote moves linearly in log followers. */
export function followerFee(followers: number | null | undefined): number {
  const n = typeof followers === "number" && Number.isFinite(followers) ? followers : FOLLOWER_FEE_KNOTS[0][0];
  const last = FOLLOWER_FEE_KNOTS.length - 1;
  if (n <= FOLLOWER_FEE_KNOTS[0][0]) return FOLLOWER_FEE_KNOTS[0][1];
  if (n >= FOLLOWER_FEE_KNOTS[last][0]) {
    const [a, fa] = FOLLOWER_FEE_KNOTS[last - 1];
    const [b, fb] = FOLLOWER_FEE_KNOTS[last];
    return logLerp(n, a, fa, b, fb);
  }
  for (let i = 1; i < FOLLOWER_FEE_KNOTS.length; i += 1) {
    const [a, fa] = FOLLOWER_FEE_KNOTS[i - 1];
    const [b, fb] = FOLLOWER_FEE_KNOTS[i];
    if (n <= b) return logLerp(n, a, fa, b, fb);
  }
  return FOLLOWER_FEE_KNOTS[last][1];
}

/** Flat fee implied by trailing-28-day GMV. Steps through $50K, then the power curve. */
export function gmvFee(gmv: number | null | undefined): number {
  const g = typeof gmv === "number" && Number.isFinite(gmv) ? gmv : 0;
  if (g < 10_000) return 20;
  if (g < 25_000) return 35;
  if (g < 50_000) return 44;
  return 62 * (g / 50_000) ** GMV_FEE_EXPONENT;
}

export function feeQuote(gmv: number | null | undefined, followers: number | null | undefined) {
  const estimated = Math.max(followerFee(followers), gmvFee(gmv));
  const typical = Math.round(estimated);
  return {
    typical,
    min: Math.max(20, Math.round(typical * 0.6)),
    max: Math.round(typical * 2),
  };
}

function sqlLogLerp(column: string, a: number, fa: number, b: number, fb: number): string {
  return `exp(ln(${fa}::numeric) + (ln((${column})::numeric / ${a}) / ln(${b}::numeric / ${a})) * ln(${fb}::numeric / ${fa}))`;
}

export function followerFeeSql(column: string): string {
  const last = FOLLOWER_FEE_KNOTS.length - 1;
  const [floorN, floorFee] = FOLLOWER_FEE_KNOTS[0];
  const [hiN, hiFee] = FOLLOWER_FEE_KNOTS[last];
  const [prevN, prevFee] = FOLLOWER_FEE_KNOTS[last - 1];
  const arms = [
    `WHEN ${column} IS NULL OR ${column} <= ${floorN} THEN ${floorFee}`,
    `WHEN ${column} >= ${hiN} THEN ${sqlLogLerp(column, prevN, prevFee, hiN, hiFee)}`,
  ];
  for (let i = 1; i < FOLLOWER_FEE_KNOTS.length; i += 1) {
    const [a, fa] = FOLLOWER_FEE_KNOTS[i - 1];
    const [b, fb] = FOLLOWER_FEE_KNOTS[i];
    arms.push(`WHEN ${column} <= ${b} THEN ${sqlLogLerp(column, a, fa, b, fb)}`);
  }
  return `CASE ${arms.join(" ")} END`;
}

export function gmvFeeSql(column: string): string {
  return `CASE
    WHEN COALESCE(${column}, 0) < 10000 THEN 20
    WHEN ${column} < 25000 THEN 35
    WHEN ${column} < 50000 THEN 44
    ELSE 62 * power((${column})::numeric / 50000, ${GMV_FEE_EXPONENT})
  END`;
}
