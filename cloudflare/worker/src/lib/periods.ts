import type { YahooChartPoint } from "./yahoo";

// ── Changes over a week, a month, a quarter and a year ───────────────────────
// By the calendar, as quote pages count them: a week back is the last close on
// or before the same weekday. Counting rows made bitcoin's week five days long
// and moved with every session Yahoo leaves out.

const DAY_MS = 86400_000;

function monthsBefore(date: string, months: number): string {
  const [y, m, d] = date.split("-").map(Number);
  const lastDay = new Date(Date.UTC(y, m - months, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 - months, Math.min(d, lastDay))).toISOString().slice(0, 10);
}

/** Percent changes of `close`, quoted on `date`, over earlier closes (oldest first). */
export function periodChanges(points: readonly YahooChartPoint[], date: string, close: number) {
  const since = (day: string): number | null => {
    let i = points.length - 1;
    while (i >= 0 && points[i].date > day) i--;
    // A year of closes may start a few days after the day asked for.
    const base = points[i] ?? (points[0] && Date.parse(points[0].date) - Date.parse(day) <= 7 * DAY_MS ? points[0] : null);
    return base?.close ? Math.round((close / base.close - 1) * 10000) / 100 : null;
  };
  return {
    chg_1w_pct: since(new Date(Date.parse(date) - 7 * DAY_MS).toISOString().slice(0, 10)),
    chg_1m_pct: since(monthsBefore(date, 1)),
    chg_3m_pct: since(monthsBefore(date, 3)),
    chg_1y_pct: since(monthsBefore(date, 12)),
  };
}
