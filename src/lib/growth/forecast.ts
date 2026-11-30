/**
 * How many a product will sell, from its own daily sales. Pure (tested). The same classic statistics StatsForecast runs — a plain
 * average, simple exponential smoothing, smoothing on top of a weekly pattern, and Teunter–Syntetos–Babai for products that sell on few
 * days — each tried on the product's history up to four weeks ago and judged on how close it came to those four weeks. The closest one
 * forecasts; its miss on those weeks is reported with it, and widens the range. No model writes a number here.
 */
export type Method = "average" | "smoothed" | "weekly" | "intermittent";
export type Fc = {
  perDay: number; low: number; high: number; // likely units a day over the horizon, and an 80% range
  method: Method; error: number | null; // how far off the chosen method was on the last 4 weeks (0.2 = 20%); null when there was too little to test
  days: number; // days of sales history it rests on
};
export const METHOD_NAME: Record<Method, string> = { average: "average", smoothed: "recent trend", weekly: "weekly pattern", intermittent: "sells on few days" };
const HOLDOUT = 28, Z80 = 1.2816;

const mean = (a: number[]) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const ses = (y: number[], alpha: number) => { let l = mean(y.slice(0, 7)); for (const x of y) l = alpha * x + (1 - alpha) * l; return l; };
/** Teunter–Syntetos–Babai: smooths the size of a sale and, separately, the chance of a sale on a day; the forecast is their product. */
function tsb(y: number[], a = 0.1, b = 0.1): number {
  const pos = y.filter((x) => x > 0);
  let z = mean(pos), p = y.length ? pos.length / y.length : 0;
  for (const x of y) { if (x > 0) { z = a * x + (1 - a) * z; p = b + (1 - b) * p; } else p = (1 - b) * p; }
  return p * z;
}
/** Phase in the week, counted back from the last day, so the past and the future line up without calendar dates. */
const phase = (i: number, n: number) => (((i - n) % 7) + 7) % 7;
function weekly(y: number[], alpha: number): (h: number) => number {
  const n = y.length, w = y.slice(-56), m = mean(w), wn = w.length;
  const idx = Array.from({ length: 7 }, (_, ph) => { const xs = w.filter((_, j) => phase(n - wn + j, n) === ph); return m > 0 && xs.length ? Math.max(0.05, mean(xs) / m) : 1; });
  const level = ses(y.map((x, i) => x / idx[phase(i, n)]), alpha);
  return (h) => level * idx[phase(n + h - 1, n)];
}

type Model = { method: Method; fit: (y: number[]) => (h: number) => number };
function models(y: number[]): Model[] {
  const zeros = y.filter((x) => x === 0).length / Math.max(1, y.length);
  const list: Model[] = [{ method: "average", fit: (t) => { const v = mean(t.slice(-HOLDOUT)); return () => v; } }];
  for (const a of [0.05, 0.1, 0.2, 0.3]) list.push({ method: "smoothed", fit: (t) => { const v = ses(t, a); return () => v; } });
  if (y.length >= 63 + HOLDOUT && zeros < 0.6) for (const a of [0.05, 0.1, 0.2]) list.push({ method: "weekly", fit: (t) => weekly(t, a) });
  if (zeros >= 0.4) list.push({ method: "intermittent", fit: (t) => { const v = tsb(t); return () => v; } });
  return list;
}
const total = (f: (h: number) => number, n: number) => { let s = 0; for (let h = 1; h <= n; h++) s += Math.max(0, f(h)); return s; };

/** `y`: units sold each day, oldest first, the last entry yesterday, days with no sale as 0. */
export function forecastDemand(y: number[], horizon = 30): Fc {
  const days = y.length, sold = y.reduce((s, x) => s + x, 0);
  if (!days || !sold) return { perDay: 0, low: 0, high: 0, method: "average", error: null, days };
  let best: { m: Model; err: number; score: number } | null = null;
  if (days >= 42) {
    const train = y.slice(0, -HOLDOUT), test = y.slice(-HOLDOUT), actual = test.reduce((s, x) => s + x, 0), level = Math.max(mean(test), 0.1);
    if (train.some((x) => x > 0)) for (const m of models(y)) {
      const f = m.fit(train);
      // The miss on the four weeks' total, as a share of what sold (at least 3, so a week of one sale doesn't read as 100% off) —
      // and, to tell apart methods that get the total right, a tenth of their day-by-day miss.
      const err = Math.abs(total(f, HOLDOUT) - actual) / Math.max(actual, 3);
      const daily = mean(test.map((x, j) => Math.abs(Math.max(0, f(j + 1)) - x))) / level;
      const score = err + 0.1 * daily;
      if (!best || score < best.score - 1e-9) best = { m, err, score };
    }
  }
  const chosen = best?.m ?? models(y)[0], f = chosen.fit(y);
  const perDay = total(f, horizon) / horizon, T = perDay * horizon;
  // Sales are counts: Poisson spread, plus the method's own miss on the last four weeks (half the total when untested).
  const e = best?.err ?? 0.5, sd = Math.sqrt(T + (e * T) ** 2);
  const r = (x: number) => Math.round(x * 1000) / 1000;
  return { perDay: r(perDay), low: r(Math.max(0, T - Z80 * sd) / horizon), high: r((T + Z80 * sd) / horizon), method: chosen.method, error: best ? Math.round(best.err * 100) / 100 : null, days };
}
