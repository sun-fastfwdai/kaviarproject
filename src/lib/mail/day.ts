/**
 * A brand's calendar day, as UTC instants. The daily cap refills at local midnight,
 * not on a rolling 24 hours, so the whole allowance comes back at once.
 */

export interface DayWindow {
  start: Date;
  end: Date;
}

const FALLBACK = "America/Los_Angeles";

export function isValidTimezone(timezone: string): boolean {
  if (!timezone.trim()) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone });
    return true;
  } catch {
    return false;
  }
}

interface LocalParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

function localParts(at: Date, timeZone: string): LocalParts {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone, hour12: false, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(at);
  const read = (type: Intl.DateTimeFormatPartTypes) => Number.parseInt(parts.find((part) => part.type === type)?.value ?? "0", 10);
  return { year: read("year"), month: read("month"), day: read("day"), hour: read("hour") % 24, minute: read("minute"), second: read("second") };
}

function offsetAt(instant: number, timeZone: string): number {
  const parts = localParts(new Date(instant), timeZone);
  const asIfUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  return asIfUtc - instant;
}

function localMidnightUtc(at: Date, timeZone: string, addDays: number): Date {
  const today = localParts(at, timeZone);
  const naive = Date.UTC(today.year, today.month - 1, today.day + addDays, 0, 0, 0);
  const firstPass = naive - offsetAt(naive, timeZone);
  return new Date(naive - offsetAt(firstPass, timeZone));
}

/** Local day containing `now`. An unknown zone uses Pacific time, which is Kay's default. */
export function brandDay(now: Date, timezone: string | null | undefined): DayWindow {
  const zone = timezone && isValidTimezone(timezone) ? timezone : FALLBACK;
  return { start: localMidnightUtc(now, zone, 0), end: localMidnightUtc(now, zone, 1) };
}
