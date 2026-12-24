import { NDX_MEMBERS } from "./breadth";
import { readNewsCache, saveNewsCache } from "./db";
import { SP500_MEMBERS } from "./sp500";

// ── US earnings dates (News page) ────────────────────────────────────────────
// Finnhub's calendar, 15 days at a time: it answers at most 1,500 rows and
// leaves out the earliest ones past that, which a month in the middle of the
// season has. Each window is stored whole, for whatever stocks are asked about.

/** [symbol, date, "bmo" | "amc" | "", EPS estimate, revenue estimate in $M] */
export type EarningsRow = [string, string, string, number | null, number | null];

const DAY_MS = 86400_000;
const WINDOW_DAYS = 15;
const WINDOWS = 4;           // this one and the next three: 45 to 60 days ahead
const FETCHES = 2;           // windows fetched per visit; a new page asks again for the rest
const FRESH_MS = 12 * 3600_000;
const INDEX_MEMBERS = new Set<string>([...SP500_MEMBERS, ...NDX_MEMBERS]);
// The calendar has one class of these companies' shares; a list may have the other.
const OTHER_CLASS: Record<string, string> = { GOOGL: "GOOG", FOXA: "FOX", NWSA: "NWS", "BRK-A": "BRK-B" };

const day = (n: number) => new Date(n * DAY_MS).toISOString().slice(0, 10);

/** First days (since 1970) of the windows that cover `now` and what follows. */
export function earningsWindows(now: number): number[] {
  const first = Math.floor(now / DAY_MS / WINDOW_DAYS) * WINDOW_DAYS;
  return Array.from({ length: WINDOWS }, (_, i) => first + i * WINDOW_DAYS);
}

async function fetchWindow(start: number, key: string): Promise<EarningsRow[]> {
  const url = `https://finnhub.io/api/v1/calendar/earnings?from=${day(start)}&to=${day(start + WINDOW_DAYS - 1)}`;
  const resp = await fetch(url, { headers: { "X-Finnhub-Token": key }, signal: AbortSignal.timeout(10_000) });
  if (!resp.ok) throw new Error(`Finnhub earnings HTTP ${resp.status}`);
  const list = (await resp.json() as {
    earningsCalendar?: Array<{
      symbol?: string; date?: string; hour?: string; epsEstimate?: number | null; revenueEstimate?: number | null;
    }>;
  }).earningsCalendar ?? [];
  if (!list.length) throw new Error("Finnhub earnings: empty answer");
  const num = (v: number | null | undefined, unit: number, digits: number) =>
    typeof v === "number" && Number.isFinite(v) ? Number((v / unit).toFixed(digits)) : null;
  const seen = new Set<string>();
  const rows: EarningsRow[] = [];
  for (const r of list) {
    if (!r.symbol || !r.date) continue;
    const symbol = r.symbol.replace(".", "-");   // BRK.B, as Yahoo writes it: BRK-B
    if (seen.has(symbol)) continue;              // one date a stock in 15 days
    seen.add(symbol);
    rows.push([symbol, r.date, r.hour === "bmo" || r.hour === "amc" ? r.hour : "",
      num(r.epsEstimate, 1, 2), num(r.revenueEstimate, 1e6, 0)]);
  }
  return rows;
}

/**
 * Reports from `today` on: the S&P 500 and Nasdaq 100 companies' and those of
 * `symbols`, by day and then by revenue. `pending` counts the windows still to
 * be fetched, by the next call.
 */
export async function upcomingEarnings(
  db: D1Database,
  key: string,
  symbols: string[],
  today: string,
  later: (work: Promise<unknown>) => void,
): Promise<{ rows: EarningsRow[]; pending: number }> {
  const now = Date.now();
  const windows = earningsWindows(now);
  const keyOf = (start: number) => `earnings:${day(start)}`;
  const stored = await readNewsCache<EarningsRow[]>(db, windows.map(keyOf))
    .catch(() => new Map<string, { at: number; payload: EarningsRow[] }>());
  const refresh = async (start: number) => {
    const rows = await fetchWindow(start, key);
    stored.set(keyOf(start), { at: now, payload: rows });
    later(saveNewsCache(db, [[keyOf(start), rows]]).catch((e) => console.error("earnings: D1 write failed", e)));
  };
  const missing = windows.filter((w) => !stored.has(keyOf(w)));
  const old = windows.filter((w) => now - (stored.get(keyOf(w))?.at ?? now) > FRESH_MS);
  const failed = (e: unknown) => console.error("earnings:", e);
  if (missing.length) await Promise.all(missing.slice(0, FETCHES).map((w) => refresh(w).catch(failed)));
  else if (old.length) later(refresh(old[0]).catch(failed));

  const asked = new Set(symbols);
  const name = (symbol: string) => {
    const other = OTHER_CLASS[symbol];
    return other && !asked.has(symbol) && (asked.has(other) || !INDEX_MEMBERS.has(symbol)) ? other : symbol;
  };
  const rows = windows.flatMap((w) => stored.get(keyOf(w))?.payload ?? [])
    .map(([symbol, ...rest]): EarningsRow => [name(symbol), ...rest])
    .filter(([symbol, date]) => date >= today && (asked.has(symbol) || INDEX_MEMBERS.has(symbol)))
    .sort((a, b) => a[1].localeCompare(b[1]) || (b[4] ?? 0) - (a[4] ?? 0));
  return { rows, pending: Math.max(0, missing.length - FETCHES) };
}
