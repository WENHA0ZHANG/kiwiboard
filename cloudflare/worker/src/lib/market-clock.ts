import type { YahooBar } from "./yahoo";

// ── New York session clock ───────────────────────────────────────────────────
// Shared by the Worker and the daily market scan (cloudflare/scan), so both
// decide the same way whether the newest daily bar is final. Dates are New
// York's, as YYYY-MM-DD.

/** New York date, weekday and minutes since midnight. */
export function nyClock(now = new Date()): { date: string; weekday: string; minutes: number } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit",
      weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    }).formatToParts(now).map((p) => [p.type, p.value]),
  );
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    weekday: parts.weekday,
    minutes: Number(parts.hour) * 60 + Number(parts.minute),
  };
}

const BARS_FINAL = 16 * 60 + 15;

/**
 * False while the newest daily bar is today's New York session and may still
 * change: until 16:15, so the 16:00 run doesn't log a setup from a close the
 * auction hasn't settled yet.
 */
export function lastBarComplete(bars: YahooBar[], now = new Date()): boolean {
  const last = bars[bars.length - 1];
  if (!last) return true;
  const ny = nyClock(now);
  return last.date !== ny.date || ny.minutes >= BARS_FINAL;
}

// ── The NYSE's calendar ──────────────────────────────────────────────────────
const DAY_MS = 86400_000;
const dayOf = (date: string) => Date.parse(`${date}T00:00:00Z`);
const dateOf = (day: number) => new Date(day).toISOString().slice(0, 10);

// Its holidays, by the rules behind the calendar it published for 2026 to 2028
// (the page has the same, with the early closes).
function isHoliday(day: number): boolean {
  const y = new Date(day).getUTCFullYear();
  const on = (m: number, d: number) => Date.UTC(y, m - 1, d);
  const weekday = (t: number) => new Date(t).getUTCDay();
  const nth = (n: number, wd: number, m: number) => on(m, 1 + ((wd - weekday(on(m, 1)) + 7) % 7) + (n - 1) * 7);
  // On a Sunday it is kept on the Monday, on a Saturday on the Friday. New
  // Year's Day isn't, when that Friday is in the old year.
  const kept = (m: number, d: number) => on(m, d + (weekday(on(m, d)) === 0 ? 1 : weekday(on(m, d)) === 6 ? -1 : 0));
  // Easter Sunday, by the Gregorian rule.
  const a = y % 19, b = Math.floor(y / 100), c = y % 100;
  const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const e = h + l - 7 * Math.floor((a + 11 * h + 22 * l) / 451) + 114;
  return [
    kept(1, 1), nth(3, 1, 1), nth(3, 1, 2),                                // New Year, MLK Day, Presidents' Day
    on(Math.floor(e / 31), (e % 31) + 1) - 2 * DAY_MS,                     // Good Friday
    nth(1, 1, 6) - 7 * DAY_MS, kept(6, 19), kept(7, 4), nth(1, 1, 9),      // Memorial Day, Juneteenth, July 4, Labor Day
    nth(4, 4, 11), kept(12, 25),                                           // Thanksgiving, Christmas
  ].includes(day);
}

export function isSession(date: string): boolean {
  const day = dayOf(date);
  return new Date(day).getUTCDay() % 6 !== 0 && !isHoliday(day);
}

/** The first session after `date`. */
export function nextSession(date: string): string {
  let day = dayOf(date);
  do day += DAY_MS; while (!isSession(dateOf(day)));
  return dateOf(day);
}

/** The newest session whose daily bars are final. */
export function lastFinishedSession(now = new Date()): string {
  const ny = nyClock(now);
  let day = dayOf(ny.date);
  if (ny.minutes < BARS_FINAL) day -= DAY_MS;
  while (!isSession(dateOf(day))) day -= DAY_MS;
  return dateOf(day);
}
