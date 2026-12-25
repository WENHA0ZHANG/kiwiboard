import type { Env } from "./types";
import { computeMetrics } from "./analysis";
import type { MetricsContext, ScreenMeta, WatchMetrics } from "./analysis";
import { lastBarComplete } from "./market-clock";
import { readScanMeta } from "./market-scan";
import { readRegimeSnapshot } from "./regime-store";
import { fetchDailyBars, type YahooBar } from "./yahoo";

// ── Scoring stocks ───────────────────────────────────────────────────────────
// For the default watchlist (the */30 cron), a user's list (/api/watchlist)
// and the alerts on users' lists (lib/own-lists.ts).

export type ScoredSymbol = { metrics: WatchMetrics & { name: string }; bars: YahooBar[]; complete: boolean };

// Pull ~2y of daily OHLCV from Yahoo for some symbols (watchlist symbols are
// stored as plain Yahoo tickers) and run the analysis library over them.
// Symbols Yahoo gave nothing for are left out.
export async function scoreSymbols(
  entries: Array<{ symbol: string; name: string | null }>, wctx: WatchContext,
): Promise<ScoredSymbol[]> {
  const all = await fetchDailyBars(entries.map((e) => e.symbol), "2y");
  const out: ScoredSymbol[] = [];
  for (const { symbol, name } of entries) {
    const bars = all.get(symbol);
    if (!bars) continue;
    const complete = lastBarComplete(bars);
    try {
      const m = computeMetrics(symbol, bars, metricsContext(wctx, symbol, complete));
      out.push({ metrics: { ...m, name: name ?? symbol }, bars, complete });
    } catch (e) {
      console.error("scoring failed", symbol, e);   // one odd history must not stop the rest
    }
  }
  return out;
}

// What the watchlist scoring needs besides the stock's own bars: the regime
// stress count (pullback setups don't score at 2 or more), SPY's 6-month
// change for the relative-strength tag, and the market caps the last market
// scan stored (for the Leaders / Momentum screens; cached per isolate).
// Two one-row reads plus, at most every 15 minutes, a third.
export type WatchContext = { stress: number | null; spy6m: number | null; caps: Map<string, ScreenMeta> };

export async function loadWatchContext(env: Env): Promise<WatchContext> {
  const [v2, spx, caps] = await Promise.all([
    readRegimeSnapshot(env).catch(() => null),
    env.DB.prepare("SELECT meta_json FROM observations WHERE indicator_id = 'sp500_off_high' ORDER BY as_of DESC LIMIT 1")
      .first<{ meta_json: string | null }>().catch(() => null),
    readScanMeta(env.DB).catch(() => new Map<string, ScreenMeta>()),
  ]);
  let spy6m: number | null = null;
  try {
    const meta = spx?.meta_json ? JSON.parse(spx.meta_json) as { chg_6m_pct?: number } : null;
    if (typeof meta?.chg_6m_pct === "number") spy6m = meta.chg_6m_pct;
  } catch { /* keep null */ }
  return { stress: v2?.stress_count ?? null, spy6m, caps };
}

export function metricsContext(wctx: WatchContext, symbol: string, complete: boolean): MetricsContext {
  return { stress: wctx.stress, spy6m: wctx.spy6m, meta: wctx.caps.get(symbol) ?? null, lastBarComplete: complete };
}
