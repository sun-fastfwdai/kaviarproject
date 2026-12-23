/** Signed creators who actually upload. */
export const UPLOAD_RATE = 0.65;

/**
 * Product plus shipping for one creator. Treated as 0 for now — samples are
 * absorbed elsewhere and do not come out of the campaign budget.
 */
export const SAMPLE_COST_USD = 0;

/**
 * Mean videos in a creator's 30-day window.
 *
 * The stored GMV is the whole window, not one video. The mean of the 30-day
 * video-rank pull (600 creators, levels 1–4) is 75, and most of that sample
 * hit the 100-video cap, so 75 is a floor. One campaign video is this share
 * of the 30-day GMV. The forecast still multiplies by the chance of a post
 * when it plans a budget. That product is not what a person should read.
 */
export const VIDEOS_PER_30D = 75;

/**
 * Videos asked of one creator. Fixed at one: the flat fee is paid per creator
 * and the reply model predicts whether a creator delivers at all, so a second
 * video was a free multiplier on every outcome and nothing else. Holding it at
 * one keeps the creators who deliver and the videos they hand over the same
 * number, which is the only reading of the plan that is not ambiguous.
 */
export const VIDEOS_PER_CREATOR = 1;

/**
 * Turn a 30-day view total into one video's median and spread.
 *
 * Fit on the 562 creators who have at least five revenue-ranked videos.
 * `content_views / 75` is the only view number the other 180k have, and it
 * is a mean pulled up by one viral video. On that sample,
 * log(median) = 1.4251 + 0.5419 log(average).
 * The ±1 and ±2 SD bands use ordinary videos only, under 10× the median.
 * Their standard deviation is 1.68× the median. The full-sample spread
 * counted the viral tail, so a plan's +1 SD outran the viral case.
 */
export const VIEW_MEDIAN_LOG = { intercept: 1.4251, slope: 0.5419 };

/**
 * The last three weeks of a campaign are for posting, not for new email.
 * A 4-week campaign therefore mails for the first week only, and a 6-week
 * campaign mails for three weeks.
 */
export const SEND_QUIET_DAYS = 21;

/**
 * How hard a creator's variance is written off against their expected value.
 *
 * Maximising the plain expectation buys the few creators with the largest
 * payoff per dollar, and those creators almost never answer: the plan's
 * standard deviation came out larger than its mean, which is the arithmetic
 * behind a median of zero under a healthy-looking average. Creators are
 * independent, so the plan's variance is the sum of theirs and a mean-variance
 * objective stays the plain sum the greedy walk already sorts on:
 *
 *   adjusted = p * payoff - RISK_AVERSION * p * (1 - p) * payoff^2 / scale
 *
 * `scale` is the 99th percentile payoff in the pool, which makes the constant
 * unit-free and the same number for every goal. Swept against the beauty set
 * at 28 days, `mean - sigma` turns positive between 0.25 and 0.5 and peaks at
 * 0.5 for GMV, views and profit alike, with the median within a few percent of
 * its own peak there. At a $1,000 GMV goal it trades a fifth of the expected
 * GMV for a median that rises by about half and a chance of no video at all
 * that falls from 48% to 8%.
 */
export const RISK_AVERSION = 0.5;

/** Runs of the whole plan. Enough to read a 10th percentile off, cheap enough
 * to do on every keystroke of the budget field. */
export const SIM_RUNS = 2_000;

/** Beauty. The live campaign forecast reads this Kalodata category only. */
export const FORECAST_CATEGORY_ID = "601450";
