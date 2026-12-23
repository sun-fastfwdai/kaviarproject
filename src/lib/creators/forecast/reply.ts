export const MODEL = "cure-weibull-prior-v2";

const day1Mass = -Math.log(1 - 0.47);
const day7Mass = -Math.log(1 - 0.91);
export const WEIBULL_K = Math.log(day7Mass / day1Mass) / Math.log(7);
export const WEIBULL_LAMBDA = 1 / Math.exp(Math.log(day1Mass) / WEIBULL_K);

export function weibullCdf(days: number): number {
  return 1 - Math.exp(-((days / WEIBULL_LAMBDA) ** WEIBULL_K));
}

export const F1 = weibullCdf(1);
export const F7 = weibullCdf(7);
export const F28 = weibullCdf(28);

// Cold outreach, not a warm list. One mail in a hundred turns into a video at
// the top tier of reach, and the rates below are a tenth of the first pass,
// which read like reply rates for creators who already know the brand.
export const REPLY_7D_BASE = [0.012, 0.012, 0.008, 0.005, 0.003, 0.0015, 0.0015, 0.0015];

export function replyQuote(level: number, followers: number) {
  const base = REPLY_7D_BASE[level] ?? REPLY_7D_BASE[REPLY_7D_BASE.length - 1];
  let multiplier = 1.2;
  if (followers >= 1_000_000) multiplier = 0.45;
  else if (followers >= 500_000) multiplier = 0.6;
  else if (followers >= 100_000) multiplier = 0.75;
  else if (followers >= 50_000) multiplier = 0.9;
  else if (followers >= 10_000) multiplier = 1;
  const p7 = Math.min(1, base * multiplier);
  return { p7, pi: Math.min(1, p7 / 0.91) };
}

export function sqlNumber(value: number): number {
  return Number(value.toFixed(6));
}
