import { wrappedStats, type WrappedStatsInput } from './wrapped.js';

// In January, a year in review defaults to the year that just ended.
// GitHub's weekly commit buckets start on Sunday, so the new year often has no
// weeks yet on January 1–2.
export function defaultWrappedYear(now: Date = new Date()): number {
  return now.getMonth() === 0 ? now.getFullYear() - 1 : now.getFullYear();
}

// Explicit --year always wins. In January, a brand-new repo may only have stats
// for the current year; fall back to that year when the previous year is empty.
export function resolveWrappedYear(
  requestedYear: number | undefined,
  repo: WrappedStatsInput | null | undefined,
  now: Date = new Date(),
): number {
  if (requestedYear !== undefined) return requestedYear;
  const year = defaultWrappedYear(now);
  if (
    repo &&
    now.getMonth() === 0 &&
    !wrappedStats(repo, year) &&
    wrappedStats(repo, now.getFullYear())
  ) {
    return now.getFullYear();
  }
  return year;
}
