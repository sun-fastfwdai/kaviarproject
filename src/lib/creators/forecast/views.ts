import { VIDEOS_PER_30D, VIEW_MEDIAN_LOG } from "./constants";

export const VIEW_BODY_STD_RATIO = 1.68;

/** Median views of one video, and the standard deviation of an ordinary video. */
export function projectedVideoViews(views30d: number): { median: number; std: number } {
  if (!(views30d > 0)) return { median: 0, std: 0 };
  const logAvg = Math.log(views30d / VIDEOS_PER_30D);
  const median = Math.exp(VIEW_MEDIAN_LOG.intercept + VIEW_MEDIAN_LOG.slope * logAvg);
  return { median, std: median * VIEW_BODY_STD_RATIO };
}
