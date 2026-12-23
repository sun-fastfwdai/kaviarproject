import { SIM_RUNS, VIDEOS_PER_CREATOR } from "./constants";

/** Low, median, high — the 10th, 50th and 90th percentile of the runs. */
export interface Band {
  low: number;
  mid: number;
  high: number;
}

export interface ForecastRange {
  videos: Band;
  views: Band;
  gmv: Band;
  profit: Band;
  /** Share of runs where nobody posts. */
  nothing: number;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const at = (sorted.length - 1) * p;
  const lo = Math.floor(at);
  const hi = Math.ceil(at);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (at - lo);
}

function band(runs: number[]): Band {
  const sorted = [...runs].sort((a, b) => a - b);
  return {
    low: percentile(sorted, 0.1),
    mid: percentile(sorted, 0.5),
    high: percentile(sorted, 0.9),
  };
}

/**
 * Play the plan out 2,000 times. Each creator posts or does not, and when they
 * post they deliver their videos, views and GMV, and take their fee and the ad
 * spend their tier implies. Averages hide that most runs of a thin plan return
 * nothing at all, so the composer reads the percentiles instead.
 */
export function simulate(
  p: number[],
  viewsIfPost: number[],
  gmvIfPost: number[],
  fee: number[],
  adRatio: number[],
  commission: number,
): ForecastRange {
  const videos: number[] = [];
  const views: number[] = [];
  const gmv: number[] = [];
  const profit: number[] = [];
  let nothing = 0;
  for (let run = 0; run < SIM_RUNS; run += 1) {
    let runVideos = 0;
    let runViews = 0;
    let runGmv = 0;
    let runCost = 0;
    for (let i = 0; i < p.length; i += 1) {
      if (Math.random() >= p[i]) continue;
      runVideos += VIDEOS_PER_CREATOR;
      runViews += viewsIfPost[i];
      runGmv += gmvIfPost[i];
      runCost += fee[i] + gmvIfPost[i] * adRatio[i];
    }
    if (runVideos === 0) nothing += 1;
    videos.push(runVideos);
    views.push(runViews);
    // GMV stays the sales. Commission is that number times the rate, and
    // profit is what remains after the cut and the budget spend.
    gmv.push(runGmv);
    profit.push(runGmv * (1 - commission) - runCost);
  }
  return {
    videos: band(videos),
    views: band(views),
    gmv: band(gmv),
    profit: band(profit),
    nothing: nothing / SIM_RUNS,
  };
}
