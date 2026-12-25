import type { Env, Observation, StressInput } from "./lib/types";
import { ALL_INDICATOR_IDS } from "./lib/types";
import {
  getLatestObservations,
  getRecentObservations,
  upsertObservations,
  getLastUpdateTime,
  setLastCronRun,
  getMarketOverviewRows,
  replacesMarketRow,
  upsertMarketOverviewRows,
  getNewsCacheEntry,
  upsertNewsCache,
  getWatchlist,
  addWatchlistSymbol,
  removeWatchlistSymbol,
  reorderWatchlist,
  getWatchlistMetricsFor,
  getWatchlistMetricAges,
  upsertWatchlistMetrics,
} from "./lib/db";
import type { WatchlistRow } from "./lib/db";
import { getSupabaseUser, isAdmin } from "./lib/auth";
import { checkRegimeAlert, currentRegime, deliver, pushConfigured, regimeMessage } from "./lib/alerts";
import type { AlertTarget } from "./lib/alerts";
import { sbDeleteUser, sbSelect, supabaseAdminConfigured } from "./lib/supabase";
import { computeSignals } from "./lib/signals";
import { REGIME_SERIES_ID, getRegime, readRegimeSnapshot, refreshRegimeSnapshot } from "./lib/regime-store";
import {
  fetchChartSeries, fetchDailyBars, fetchIndexDaily, fetchIndexSessions, fetchYahooChart, fetchYahooOHLCV, fetchYahooNews, fetchYahooSpark,
} from "./lib/yahoo";
import type { IndexSessions, YahooBar, YahooChartPoint } from "./lib/yahoo";
import { ASSET_RE, assetLabel, cleanAssetName, resolveSymbol, searchSymbols, verifySymbol } from "./lib/symbols";
import type { SymbolKind, SymbolMatch } from "./lib/symbols";
import { computeMetrics, ema } from "./lib/analysis";
import type { MetricsContext, ScreenMeta } from "./lib/analysis";
import type { WatchMetrics } from "./lib/analysis";
import {
  getActiveSignals, gradeSignal, insertSignals, recentSignals, signalChanged, signalsFromMetrics, updateSignals,
} from "./lib/signal-log";
import type { SignalRow } from "./lib/signal-log";
import { findBuyPoints, pushBuyPoints } from "./lib/setup-alerts";
import type { BuyPointAlert } from "./lib/setup-alerts";
import { lastBarComplete, nyClock } from "./lib/market-clock";
import { getMarketScan, readScanMeta, readScanStatus } from "./lib/market-scan";
import { startScanIfBehind } from "./lib/scan-dispatch";
import { fetchStooqDailyCloses, fetchStooqQuote } from "./lib/stooq";
import { fetchCompanyNews, fetchGeneralNews, newsTickerForYahooSymbol } from "./lib/finnhub";
import { DAILY_SOURCES, fetchAllProviders } from "./lib/fetchers";
import { countSubrequests, requestsSoFar } from "./lib/subrequests";
import { fetchNdxBreadth, fetchSp500Breadth } from "./lib/breadth";
import { WORLD_INDICES, getIndexMeta, mergeWorldQuotes } from "./lib/world";
import type { WorldIndex, WorldQuote } from "./lib/world";
import { upcomingEarnings } from "./lib/earnings";
import { newestStories } from "./lib/list-news";
import { periodChanges } from "./lib/periods";

// ── CORS helpers ─────────────────────────────────────────────────────────────
// The SPA is served from Pages while the API lives on workers.dev, so every
// non-simple request is preflighted. DELETE must be advertised here or the
// browser blocks the watchlist remove button before it ever reaches us.
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET,POST,DELETE,OPTIONS",
  // Authorization carries the Supabase access token for admin-only writes.
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
  "Access-Control-Max-Age": "86400",
};

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json",
      // All API responses are dynamic — never let Cloudflare's edge or the
      // browser cache them, otherwise the dashboard can show a stale
      // "Last Updated" timestamp depending on which edge / cache hop is hit.
      "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
      "CDN-Cache-Control": "no-store",
      "Cloudflare-CDN-Cache-Control": "no-store",
      ...CORS,
    },
  });
}

function err(msg: string, status = 400): Response {
  return json({ error: msg }, status);
}

// ── Indicator metadata ────────────────────────────────────────────────────────
// Key Indicators names, short enough for one line.
const INDICATOR_NAMES: Record<string, string> = {
  us_high_yield_spread:    "US High Yield Spread (OAS)",
  cnn_fear_greed_index:    "Fear & Greed Index",
  cnn_put_call_options:    "Put/Call Ratio (5-Day Avg)",
  sp500_pe_ratio:          "S&P 500 P/E Ratio",
  nasdaq100_pe_ratio:      "Nasdaq 100 P/E Ratio",
  sp500_rsi:               "S&P 500 RSI (14-Day)",
  nasdaq100_above_20d_ma:  "Nasdaq 100 > 20-Day MA (%)",
  vix:                     "VIX (S&P 500 Volatility)",
  cboe_skew:               "CBOE SKEW (Tail Risk)",
  yc_10y_2y:               "10Y-2Y Yield Curve",
  market_regime:           "Market Regime",
  real_yield_10y:          "10Y Real Yield (TIPS)",
  ust_10y:                 "10Y Treasury Yield",
  move_index:              "MOVE (Bond Volatility)",
  nfci:                    "Financial Conditions (NFCI)",
  sp500_above_50d_ma:      "S&P 500 > 50-Day MA (%)",
  sp500_off_high:          "S&P 500 vs 52-Wk High (%)",
};

// Regime v2 stress series listed under the ten scored indicators, with the
// stress input each one feeds (its row shows "Top signal" while that fires).
const STRESS_SERIES_ROWS: Record<string, StressInput["id"]> = {
  real_yield_10y: "rates", ust_10y: "rates", move_index: "move", nfci: "nfci",
  sp500_above_50d_ma: "narrow", sp500_off_high: "narrow",
};
const HISTORY_IDS = new Set<string>([...ALL_INDICATOR_IDS, ...Object.keys(STRESS_SERIES_ROWS), REGIME_SERIES_ID]);

const INDICATOR_SOURCE_URLS: Record<string, string> = {
  us_high_yield_spread:   "https://fred.stlouisfed.org/series/BAMLH0A0HYM2",
  cnn_fear_greed_index:   "https://edition.cnn.com/markets/fear-and-greed",
  cnn_put_call_options:   "https://edition.cnn.com/markets/fear-and-greed",
  sp500_pe_ratio:         "https://www.longtermtrends.com/sp500-price-earnings-shiller-pe-ratio/",
  nasdaq100_pe_ratio:     "https://worldperatio.com/index/nasdaq-100/",
  sp500_rsi:              "https://www.investing.com/indices/us-spx-500-technical",
  nasdaq100_above_20d_ma: "https://finance.yahoo.com/quote/%5ENDX/components/",
  vix:                    "https://edition.cnn.com/markets/fear-and-greed",
  cboe_skew:              "https://finance.yahoo.com/quote/%5ESKEW",
  yc_10y_2y:              "https://fred.stlouisfed.org/series/T10Y2Y",
  real_yield_10y:         "https://fred.stlouisfed.org/series/DFII10",
  ust_10y:                "https://fred.stlouisfed.org/series/DGS10",
  nfci:                   "https://fred.stlouisfed.org/series/NFCI",
  move_index:             "https://finance.yahoo.com/quote/%5EMOVE",
  sp500_above_50d_ma:     "https://finance.yahoo.com/quote/%5EGSPC/components/",
  sp500_off_high:         "https://finance.yahoo.com/quote/%5EGSPC",
};

// Chart lines: the rules the regime (v2) scores today, nothing retired.
// By default a top fires at or above `top` and a bottom at or below
// `bottom`; `*_dir` flips that (VIX, Put/Call, HY, the regime itself).
const INDICATOR_THRESHOLDS: Record<string, {
  top?: number; bottom?: number; top_zone?: number[];
  top_dir?: "above" | "below"; bottom_dir?: "above" | "below";
  top_label?: string; bottom_label?: string;
}> = {
  cnn_fear_greed_index:   { top: 75.0, bottom: 25.0 },
  cnn_put_call_options:   { top: 0.55, top_dir: "below", bottom: 0.95, bottom_dir: "above" },
  vix:                    { bottom: 25.0, bottom_dir: "above" },
  sp500_rsi:              { bottom: 30.0 },
  sp500_pe_ratio:         { top: 31.0, bottom: 25.0 },
  nasdaq100_pe_ratio:     { top: 30.0, bottom: 26.0 },
  nasdaq100_above_20d_ma: { bottom: 20.0 },
  us_high_yield_spread:   { bottom: 4.0, bottom_dir: "above" },
  cboe_skew:              { top: 150.0, bottom: 135.0 },
  yc_10y_2y:              { top_zone: [-0.05, 0.6] },
  move_index:             { top: 110.0 },
  market_regime:          { top: -4.5, top_dir: "below", top_label: "Risk", bottom: 4.5, bottom_dir: "above", bottom_label: "Buy" },
};

// Stress rules whose trigger moves with the series: the level a reading
// must reach to fire, on the same rows and steps as lib/regime.ts
// (HY in %: +0.40 in 20 rows or +0.60 over the 60-row low).
const DYNAMIC_TOP: Partial<Record<string, (v: number[], i: number) => number | null>> = {
  us_high_yield_spread: (v, i) => (i < 20 ? null : Math.min(v[i - 20] + 0.40, Math.min(...v.slice(Math.max(0, i - 59), i + 1)) + 0.60)),
  real_yield_10y:       (v, i) => (i < 20 ? null : v[i - 20] + 0.25),
  ust_10y:              (v, i) => (i < 20 ? null : v[i - 20] + 0.40),
  nfci:                 (v, i) => (i < 4 ? null : v[i - 4] + 0.05),
};

// ── Default market symbols ────────────────────────────────────────────────────
// Rows Futures & Crypto on the Global tab starts with.
// `name` is the display label the SPA uses in the table — keep it stable even
// when Yahoo's own ticker looks different (e.g. GC=F vs XAU, BTC-USD vs BTC).
// Previously we wrote `name: yahooSym` into D1 which caused the Reload button
// to "rename" rows to their Yahoo slugs.
const DEFAULT_ITEMS: Array<{ symbol: string; yahoo: string; name: string }> = [
  { symbol: "btc.v",    yahoo: "BTC-USD", name: "BTC"   },
  { symbol: "xauusd",   yahoo: "GC=F",    name: "XAU"   },
  { symbol: "xagusd",   yahoo: "SI=F",    name: "XAG"   },
];

function friendlyNameForSymbol(symbol: string): string {
  const s = (symbol || "").trim();
  for (const item of DEFAULT_ITEMS) {
    if (item.symbol.toLowerCase() === s.toLowerCase()) return item.name;
  }
  if (s.toLowerCase().endsWith(".us")) return s.slice(0, -3).toUpperCase();
  return s.toUpperCase();
}

function toYahooSymbol(raw: string): string | null {
  if (!raw) return null;
  const s = raw.trim();
  for (const item of DEFAULT_ITEMS) {
    if (item.symbol.toLowerCase() === s.toLowerCase()) return item.yahoo;
  }
  if (s.toLowerCase().endsWith(".us")) return s.slice(0, -3).toUpperCase();
  return s.toUpperCase();
}

// ── Market overview: fetch from Yahoo ────────────────────────────────────────
type MarketItem = { symbol: string; yahoo: string; name: string };
const MARKET_ROW_FALLBACKS = 3;  // per-symbol chart calls allowed when spark skips a symbol

/**
 * Rows for many symbols with one spark request per 20 symbols (the three
 * defaults take one). A symbol spark leaves out is retried with its own chart
 * request, up to MARKET_ROW_FALLBACKS of them.
 */
async function buildMarketRows(items: MarketItem[]): Promise<Record<string, unknown>[]> {
  let series = new Map<string, YahooChartPoint[]>();
  try {
    series = await fetchYahooSpark(items.map((i) => i.yahoo), "1y", "1d", true);
  } catch (e) {
    console.error("buildMarketRows: spark failed", e);
  }
  const rows: Record<string, unknown>[] = [];
  const missing: MarketItem[] = [];
  for (const item of items) {
    const points = series.get(item.yahoo);
    const row = points ? marketRowFromPoints(item, points) : null;
    if (row) rows.push(row); else missing.push(item);
  }
  const retried = await Promise.allSettled(
    missing.slice(0, MARKET_ROW_FALLBACKS).map((i) => buildMarketRow(i.symbol, i.yahoo, i.name)),
  );
  for (const r of retried) if (r.status === "fulfilled" && r.value) rows.push(r.value);
  return rows;
}

async function buildMarketRow(
  symbol: string,
  yahooSym: string,
  displayName: string,
): Promise<Record<string, unknown> | null> {
  try {
    const points = await fetchYahooChart(yahooSym, "1y", "1d");
    return marketRowFromPoints({ symbol, yahoo: yahooSym, name: displayName }, points);
  } catch {
    return null;
  }
}

function marketRowFromPoints(item: MarketItem, points: YahooChartPoint[]): Record<string, unknown> | null {
  if (!points.length) return null;
  const { date, close } = points[points.length - 1];
  return {
    symbol: item.symbol, name: item.name, as_of: date, close, ...periodChanges(points, date, close),
    source_url: `https://finance.yahoo.com/quote/${encodeURIComponent(item.yahoo)}`,
  };
}

// ── Watchlist defaults (page 05) ─────────────────────────────────────────────
// Seeded once into D1 the first time the watchlist is read while empty.
const WATCHLIST_DEFAULTS = [
  "NVO", "AAPL", "GOOG", "NVDA", "TSLA", "META", "MSFT",
  "HOOD", "MU", "BRK-B", "RKLB", "AMZN", "KO",
];

async function seedDefaultWatchlistIfEmpty(env: Env): Promise<boolean> {
  // A kv flag means we only ever auto-seed once — so deliberately clearing
  // the whole list later won't keep re-filling it.
  const flag = await env.DB.prepare(
    "SELECT value FROM kv_store WHERE key = 'watchlist_seeded'",
  ).first<{ value: string }>();
  if (flag) return false;

  const now = new Date().toISOString();
  const stmts = WATCHLIST_DEFAULTS.map((s) =>
    env.DB.prepare(
      `INSERT INTO watchlist (symbol, name, note, added_at)
       VALUES (?, ?, NULL, ?) ON CONFLICT(symbol) DO NOTHING`,
    ).bind(s, s, now),
  );
  stmts.push(
    env.DB.prepare(
      `INSERT INTO kv_store (key, value, updated_at)
       VALUES ('watchlist_seeded', '1', datetime('now'))
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    ),
  );
  await env.DB.batch(stmts);
  return true;
}

// ── Market-timing tiles (page 05) ────────────────────────────────────────────
// Generic trend read on SPY & QQQ (price vs 21 EMA, 8/21/50 EMA stack) — the
// "is this a friendly environment?" gauge at the top of the page. No
// proprietary methodology text is reproduced.
function buildMarketTiming(yahooSym: string, name: string, bars: YahooBar[] = []) {
  if (bars.length < 60) return { symbol: yahooSym, name, ok: false } as Record<string, unknown>;
  const closes = bars.map((b) => b.close);
  const e8 = ema(closes, 8);
  const e21 = ema(closes, 21);
  const e50 = ema(closes, 50);
  const n = bars.length;
  const price = closes[n - 1];
  const prev = closes[n - 2];
  const ema8v = e8[n - 1], ema21v = e21[n - 1], ema50v = e50[n - 1];

  const above21 = price > ema21v;
  const stacked = ema8v > ema21v && ema21v > ema50v;
  const rising21 = ema21v > e21[n - 6];

  let status: string;
  let tier: string;
  if (above21 && stacked && rising21) { status = "Risk-On"; tier = "on"; }
  else if (above21 && ema8v > ema21v) { status = "Constructive"; tier = "mild"; }
  else if (above21) { status = "Mixed"; tier = "neutral"; }
  else { status = "Risk-Off"; tier = "off"; }

  return {
    symbol: yahooSym, name, ok: true,
    price: Math.round(price * 100) / 100,
    chg_1d_pct: prev ? Math.round((price / prev - 1) * 10000) / 100 : null,
    ema8: Math.round(ema8v * 100) / 100,
    ema21: Math.round(ema21v * 100) / 100,
    ema50: Math.round(ema50v * 100) / 100,
    above_21ema: above21,
    stacked,
    status, tier,
  } as Record<string, unknown>;
}

// ── Watchlist metric builder (page 05) ───────────────────────────────────────
type ScoredSymbol = { metrics: WatchMetrics & { name: string }; bars: YahooBar[]; complete: boolean };

// Pull ~2y of daily OHLCV from Yahoo for some symbols (watchlist symbols are
// stored as plain Yahoo tickers) and run the analysis library over them.
// Symbols Yahoo gave nothing for are left out.
async function scoreSymbols(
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
type WatchContext = { stress: number | null; spy6m: number | null; caps: Map<string, ScreenMeta> };

async function loadWatchContext(env: Env): Promise<WatchContext> {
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

function metricsContext(wctx: WatchContext, symbol: string, complete: boolean): MetricsContext {
  return { stress: wctx.stress, spy6m: wctx.spy6m, meta: wctx.caps.get(symbol) ?? null, lastBarComplete: complete };
}

// ── Watchlist access control ────────────────────────────────────────────────
// The default watchlist (the owner's list) is what every visitor sees, so writing to it requires
// a signed-in Supabase user whose email is in the ADMIN_EMAILS secret.
// (Previously POST/DELETE/reorder were open to anyone on the internet.)
async function requireAdmin(request: Request, env: Env): Promise<Response | null> {
  const user = await getSupabaseUser(request, env);
  if (!user) return err("Sign in required", 401);
  if (!isAdmin(user, env)) return err("Only the site admin can edit the default watchlist", 403);
  return null;
}

// Simple D1-backed limiter: true at most once per `seconds` for a given key.
async function allowOncePer(env: Env, key: string, seconds: number): Promise<boolean> {
  const now = Math.floor(Date.now() / 1000);
  const prev = await env.DB.prepare("SELECT value FROM kv_store WHERE key = ?")
    .bind(key).first<{ value: string }>();
  if (prev && now - (parseInt(prev.value, 10) || 0) < seconds) return false;
  await env.DB.prepare(
    "INSERT INTO kv_store (key, value, updated_at) VALUES (?, ?, datetime('now')) " +
      "ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
  ).bind(key, String(now)).run();
  return true;
}

// `?refresh=1` re-scores every requested symbol (one Yahoo fetch each), so an
// anonymous caller gets at most one forced refresh per IP every 2 minutes;
// otherwise the request is served from cache instead of failing.
function allowWatchlistRefresh(request: Request, env: Env): Promise<boolean> {
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  return allowOncePer(env, `ratelimit:wlrefresh:${ip}`, 120);
}

const WATCH_SYMBOL_RE = /^[A-Z0-9][A-Z0-9.-]{0,9}$/;

// Light per-isolate throttle for the ticker type-ahead: one request per
// pause in typing, so 60 a minute per IP is plenty for a person.
const symbolSearchHits = new Map<string, { at: number; n: number }>();
function allowSymbolSearch(request: Request): boolean {
  const ip = request.headers.get("CF-Connecting-IP") || "?";
  const now = Date.now();
  const e = symbolSearchHits.get(ip);
  if (!e || now - e.at > 60_000) {
    if (symbolSearchHits.size > 5000) symbolSearchHits.clear();
    symbolSearchHits.set(ip, { at: now, n: 1 });
    return true;
  }
  e.n += 1;
  return e.n <= 60;
}
const MAX_PERSONAL_SYMBOLS = 100;   // matches the per-list cap in Supabase
const MARKET_NEWS_COUNT = 8;        // Market Headlines on the News page

/** The tickers of a watchlist passed as ?symbols=A,B,C. */
function symbolList(url: URL): string[] {
  return [...new Set(
    (url.searchParams.get("symbols") ?? "").split(",").map((s) => s.trim().toUpperCase()).filter((s) => WATCH_SYMBOL_RE.test(s)),
  )].slice(0, MAX_PERSONAL_SYMBOLS);
}
const MAX_SCORED_PER_REQUEST = 12;  // keeps one request inside the CPU budget
const PERSONAL_STALE_SECONDS = 30 * 60;

// Score a list of symbols from the shared metrics cache, computing what's
// missing. Personal lists (`personal = true`) are arbitrary and possibly long,
// so only a few symbols are (re)scored per request; anything still waiting is
// returned in `pending` and the page asks again. Personal symbols also aren't
// refreshed by the cron, so cached numbers older than 30 min are re-scored
// (while still being shown in the meantime).
async function scoreWatchlist(
  env: Env,
  ctx: ExecutionContext,
  entries: WatchlistRow[],
  force: boolean,
  personal: boolean,
) {
  const symbols = entries.map((e) => e.symbol);
  const { map, ageSec, freshest: cachedFreshest } = await getWatchlistMetricsFor(
    env.DB, symbols, !personal && force ? 0 : 24 * 3600,
  );
  let freshest = cachedFreshest;
  const needs = entries.filter((e) =>
    !map[e.symbol] || (personal && (force || ageSec[e.symbol] > PERSONAL_STALE_SECONDS)),
  );
  const targets = personal ? needs.slice(0, MAX_SCORED_PER_REQUEST) : needs;
  if (targets.length) {
    const wctx = await loadWatchContext(env);
    const writes: Array<{ symbol: string; focus_score: number; payload: unknown }> = [];
    for (const { metrics } of await scoreSymbols(targets, wctx)) {
      map[metrics.symbol] = metrics;
      writes.push({ symbol: metrics.symbol, focus_score: metrics.focus_score ?? 0, payload: metrics });
    }
    if (writes.length) {
      ctx.waitUntil(upsertWatchlistMetrics(env.DB, writes));
      freshest = Date.now();
    }
  }
  const scored = new Set(targets.map((t) => t.symbol));
  const pending = needs.filter((e) => !scored.has(e.symbol)).map((e) => e.symbol);

  const rows = entries.map((w) => {
    const m = (map[w.symbol] as Record<string, unknown>) || null;
    return {
      symbol: w.symbol,
      name: w.name || (m?.name as string) || w.symbol,
      note: w.note,
      added_at: w.added_at,
      metrics: m,
    };
  });

  // Special focus: anything with focus_score >= 4, sorted by score desc.
  const score = (r: { metrics: unknown }) => (r.metrics as { focus_score?: number } | null)?.focus_score ?? 0;
  const focus = rows.filter((r) => score(r) >= 4).sort((a, b) => score(b) - score(a));

  return {
    rows, focus, pending,
    computed_at: freshest ? new Date(freshest).toISOString() : null,
  };
}

// Default-watchlist pacing for the */30 cron. Each symbol costs one Yahoo
// chart request (OHLCV has no batch endpoint), plus one per six symbols while
// Yahoo lacks a session, so a run refreshes at most WATCHLIST_REFRESH_MAX
// symbols (fewer when the sources before them used up more of the 50 requests),
// stalest first, and a longer list simply takes more than one run.
// Daily bars only move while the US market is open; outside that window each
// symbol is refreshed every 6 hours, which keeps the cached rows well under
// the 24 hours /api/watchlist accepts.
const WATCHLIST_REFRESH_MAX = 20;
const REQUESTS_KEPT_FREE = 10;   // for signals on symbols off the list (4) and push alerts
const watchlistBudget = () =>
  Math.max(5, Math.min(WATCHLIST_REFRESH_MAX, Math.floor(((50 - REQUESTS_KEPT_FREE - requestsSoFar()) * 6) / 7)));
const WATCHLIST_MIN_AGE_OPEN_SEC = 25 * 60;
const WATCHLIST_MIN_AGE_CLOSED_SEC = 6 * 3600;

/** Mon–Fri 09:00–17:00 New York time: the session plus the first run after the close. */
function usMarketWindowOpen(now = new Date()): boolean {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone: "America/New_York", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    }).formatToParts(now).map((p) => [p.type, p.value]),
  );
  if (parts.weekday === "Sat" || parts.weekday === "Sun") return false;
  const minutes = Number(parts.hour) * 60 + Number(parts.minute);
  return minutes >= 9 * 60 && minutes < 17 * 60;
}

async function refreshWatchlistMetrics(
  env: Env,
  pace?: { max: number; minAgeSec: number },
): Promise<{ wrote: number; due: number; total: number; added: number; graded: number; alerts: string }> {
  const wl = await getWatchlist(env.DB);
  if (!wl.length) return { wrote: 0, due: 0, total: 0, added: 0, graded: 0, alerts: "none" };
  let targets = wl;
  if (pace) {
    const ages = await getWatchlistMetricAges(env.DB, wl.map((w) => w.symbol));
    const age = (symbol: string) => ages[symbol] ?? Infinity;
    targets = wl
      .filter((w) => age(w.symbol) >= pace.minAgeSec)
      .sort((a, b) => age(b.symbol) - age(a.symbol))
      .slice(0, pace.max);
  }
  const wctx = await loadWatchContext(env);
  const scored = await scoreSymbols(targets, wctx);
  const out = scored.map(({ metrics }) => ({ symbol: metrics.symbol, focus_score: metrics.focus_score ?? 0, payload: metrics }));
  if (out.length) await upsertWatchlistMetrics(env.DB, out);
  let logged: { added: number; graded: number; buyPoints: BuyPointAlert[] } = { added: 0, graded: 0, buyPoints: [] };
  if (pace && scored.length) {
    try { logged = await logAndGradeSignals(env, scored, new Set(wl.map((w) => w.symbol))); } catch (e) { console.error("signal log failed", e); }
  }
  // Buy points crossed on today's forming bar: push them to opted-in users.
  let alerts = "none";
  if (logged.buyPoints.length) {
    try { alerts = await pushBuyPoints(env, logged.buyPoints); } catch (e) { alerts = "failed"; console.error("buy-point alerts failed", e); }
  }
  return { wrote: out.length, due: targets.length, total: wl.length, added: logged.added, graded: logged.graded, alerts };
}

// ── Signal log (Phase 3) ─────────────────────────────────────────────────────
const ORPHAN_GRADES_PER_RUN = 3;
// The cron's default-watchlist refresh already has each symbol's daily bars,
// so it logs new setups and re-grades the open ones from the same data: no
// extra outbound requests. A symbol with a pending or open signal logs
// nothing new until that one is done (one trade at a time, as tested).
// Rows from the daily market scan (source "scan") are graded by the scan
// itself after each close; here they only block a second signal.
async function logAndGradeSignals(
  env: Env,
  scored: Array<{ metrics: WatchMetrics; bars: YahooBar[]; complete: boolean }>,
  watchlist: Set<string>,
): Promise<{ added: number; graded: number; buyPoints: BuyPointAlert[] }> {
  const bySymbol = new Map(scored.map((x) => [x.metrics.symbol, { bars: x.bars, complete: x.complete }]));
  const active = await getActiveSignals(env.DB);
  // Read before grading: grading uses finished bars, so a trigger crossed
  // during today's session still shows as pending here.
  const buyPoints = findBuyPoints(scored, active);
  // Signals of symbols since removed from the watchlist: fetch their bars
  // here, a few per run, so they still reach a result.
  const orphans = [...new Set(active.filter((a) => a.source !== "scan").map((a) => a.symbol))]
    .filter((sym) => !watchlist.has(sym) && !bySymbol.has(sym)).slice(0, ORPHAN_GRADES_PER_RUN);
  if (orphans.length) {
    for (const [sym, bars] of await fetchDailyBars(orphans, "2y")) bySymbol.set(sym, { bars, complete: lastBarComplete(bars) });
  }
  const changed: SignalRow[] = [];
  for (const sig of active) {
    if (sig.source === "scan") continue;
    const x = bySymbol.get(sig.symbol);
    if (!x) continue;
    const next = gradeSignal(sig, x.bars, x.complete);
    if (signalChanged(sig, next)) changed.push(next);
  }
  await updateSignals(env.DB, changed);
  const stillActive = new Set(active.filter((a) => {
    const c = changed.find((x) => x.id === a.id);
    return !c || c.status === "pending" || c.status === "open";
  }).map((a) => a.symbol));
  const fresh: SignalRow[] = [];
  for (const x of scored) {
    if (stillActive.has(x.metrics.symbol)) continue;
    // The run after a session's close logs its setups. One rebuilt since then
    // has an estimated volume: nothing new is logged from it.
    if (x.bars[x.bars.length - (x.complete ? 1 : 2)]?.volumeEstimated) continue;
    for (const sig of signalsFromMetrics(x.metrics, x.bars, x.complete).slice(0, 1)) {
      fresh.push(gradeSignal(sig, x.bars, x.complete));
    }
  }
  await insertSignals(env.DB, fresh);
  return { added: fresh.length, graded: changed.length, buyPoints };
}

// Daily sources (FRED, the two PE pages) are fetched by the */30 cron at most
// this often; the time of each one's last successful fetch lives in kv_store.
const DAILY_SOURCE_HOURS = 6;
const DAILY_SOURCE_KEY = "providers:last_ok";

async function readJsonKv<T = Record<string, number>>(env: Env, key: string): Promise<Partial<T>> {
  const row = await env.DB.prepare("SELECT value FROM kv_store WHERE key = ?").bind(key).first<{ value: string }>();
  try { return row ? JSON.parse(row.value) as Partial<T> : {}; } catch { return {}; }
}

async function writeJsonKv(env: Env, key: string, value: unknown): Promise<void> {
  await env.DB.prepare(
    "INSERT INTO kv_store (key, value, updated_at) VALUES (?, ?, datetime('now')) " +
      "ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
  ).bind(key, JSON.stringify(value)).run();
}

// ── World index quotes (Global map, Market tab cards) ────────────────────────
// The last good quotes stay in kv_store: visits within five minutes share one
// Yahoo request, and when Yahoo fails the page still has the stored ones.
const WORLD_QUOTES_KEY = "world:quotes";
const WORLD_QUOTES_FRESH_MS = 5 * 60 * 1000;
type WorldQuotes = { fetched_at: number; quotes: Record<string, WorldQuote> };

async function loadWorldQuotes(env: Env, ctx: ExecutionContext, force: boolean): Promise<WorldQuotes> {
  const kv = await readJsonKv<WorldQuotes>(env, WORLD_QUOTES_KEY).catch(() => ({} as Partial<WorldQuotes>));
  const stored: WorldQuotes = { fetched_at: kv.fetched_at ?? 0, quotes: kv.quotes ?? {} };
  if (!force && Date.now() - stored.fetched_at < WORLD_QUOTES_FRESH_MS) return stored;
  const sessions = await fetchIndexSessions(WORLD_INDICES.map((m) => m.yahoo))
    .catch(() => new Map<string, IndexSessions>());
  if (!sessions.size) return stored;
  const fresh: WorldQuotes = { fetched_at: Date.now(), quotes: mergeWorldQuotes(stored.quotes, sessions) };
  ctx.waitUntil(writeJsonKv(env, WORLD_QUOTES_KEY, fresh)
    .catch((e) => console.error("world-indices: D1 write failed", e)));
  return fresh;
}

// The daily closes the changes over a week, a month and a year are counted
// from, for the index list on the Global tab: one request for all of them
// every six hours.
const WORLD_CLOSES_KEY = "world:closes";
const WORLD_CLOSES_FRESH_MS = 6 * 3600_000;
type WorldCloses = { fetched_at: number; closes: Record<string, YahooChartPoint[]> };

async function loadWorldCloses(env: Env, ctx: ExecutionContext): Promise<WorldCloses["closes"]> {
  const kv = await readJsonKv<WorldCloses>(env, WORLD_CLOSES_KEY).catch(() => ({} as Partial<WorldCloses>));
  if (kv.closes && Date.now() - (kv.fetched_at ?? 0) < WORLD_CLOSES_FRESH_MS) return kv.closes;
  const refresh = async () => {
    const series = await fetchYahooSpark(WORLD_INDICES.map((m) => m.yahoo), "1y", "1d", true);
    const closes = { ...kv.closes };
    const ago = (days: number) => new Date(Date.now() - days * 86400_000).toISOString().slice(0, 10);
    for (const meta of WORLD_INDICES) {
      const points = series.get(meta.yahoo);
      // Only the days a week, a month and a year back are looked up in.
      if (points) closes[meta.stooq] = points.filter((p) => p.date > ago(45) || p.date < ago(350));
    }
    if (series.size) await writeJsonKv(env, WORLD_CLOSES_KEY, { fetched_at: Date.now(), closes });
    return closes;
  };
  const work = refresh().catch((e) => { console.error("world-indices: closes failed", e); return kv.closes ?? {}; });
  if (!kv.closes) return work;
  ctx.waitUntil(work);
  return kv.closes;
}

/** The day's headlines for a US index (cached an hour in D1), for the map's tooltip. */
async function worldHeadlines(env: Env, ctx: ExecutionContext, meta: WorldIndex): Promise<unknown[]> {
  if (!env.FINNHUB_KEY || !meta.finnhub) return [];
  const today = new Date().toISOString().slice(0, 10);
  const cacheKey = `world:${meta.stooq}`;
  const cached = await getNewsCacheEntry(env.DB, cacheKey, today, 3600).catch(() => null);
  if (cached) return cached;
  const from = new Date(Date.now() - 3 * 86400 * 1000).toISOString().slice(0, 10);
  const news = await fetchCompanyNews(meta.finnhub, from, today, env.FINNHUB_KEY);
  ctx.waitUntil(upsertNewsCache(env.DB, cacheKey, today, news)
    .catch((e) => console.error("world-indices: news cache write failed", e)));
  return news;
}

// ── After-close jobs (second cron trigger) ───────────────────────────────────
// Must match the second entry of `crons` in wrangler.toml. It fires at 21:10,
// 22:10 and 23:10 UTC on weekdays, after the US close (21:00 UTC in winter,
// 20:00 in summer). The two breadth jobs are the heaviest work in the Worker
// (about 0.5 MB and 1 MB of JSON), so each run does at most one of them, the
// first not yet done today: NDX at 21:10, S&P 500 at 22:10, and the 23:10 run
// retries whichever failed. Every run then refreshes the regime snapshot.
// (The other regime inputs come with the */30 run: MOVE and the S&P 500's
// distance from its high ride on its Yahoo request, the FRED series are
// daily sources.)
// Cloudflare numbers weekdays 1 = Sunday … 7 = Saturday (standard cron uses
// 0 = Sunday), so the old "1-5" ran Sunday to Thursday and Friday's close was
// only handled on Sunday. MON-FRI can't be misread.
const AFTER_CLOSE_CRON = "10 21,22,23 * * MON-FRI";
const AFTER_CLOSE_KEY = "afterclose:last_ok";
// The minute and hour fields of a cron string. The scheduled handler matches
// the after-close trigger on these, so the way the weekday field is written
// can't send an after-close run down the 30-minute path.
const cronTime = (cron: string) => cron.trim().split(/\s+/).slice(0, 2).join(" ");

/** Today's date in New York (YYYY-MM-DD). */
function nyDate(now = new Date()): string {
  return nyClock(now).date;
}

async function runAfterCloseJobs(env: Env): Promise<void> {
  const t0 = Date.now();
  const today = nyDate();
  const lastOk = await readJsonKv(env, AFTER_CLOSE_KEY).catch(() => ({} as Record<string, number>));
  const doneToday = (task: string) => lastOk[task] != null && nyDate(new Date(lastOk[task])) === today;

  const heavy: Array<[string, () => Promise<Observation[]>]> = [
    ["ndx_breadth", fetchNdxBreadth],
    ["spx_breadth", fetchSp500Breadth],
  ];
  const next = heavy.find(([name]) => !doneToday(name));
  if (next) {
    const [name, fn] = next;
    try {
      const obs = await fn();
      await upsertObservations(env.DB, obs);
      const last = obs[obs.length - 1];
      console.log(`after-close: ${name} wrote=${obs.length} last=${last?.as_of}:${last?.value} (+${Date.now() - t0}ms)`);
      if (obs.length) {
        lastOk[name] = Date.now();
        await writeJsonKv(env, AFTER_CLOSE_KEY, lastOk);
      }
    } catch (e) {
      console.error(`after-close: ${name} failed`, e);
    }
  } else {
    console.log("after-close: both breadth jobs already done today");
  }

  try {
    const r = await refreshRegimeSnapshot(env);
    console.log(`after-close: regime ${r.score} ${r.label} stress=${r.stress_points} count=${r.stress_count} (+${Date.now() - t0}ms)`);
  } catch (e) {
    console.error("after-close: regime snapshot failed", e);
  }

  // GitHub's own schedule for the market scan can be dropped; start it from
  // here when the stored scan misses today's close (lib/scan-dispatch.ts).
  try {
    const r = await startScanIfBehind(env, await readScanStatus(env.DB), "after-close cron");
    console.log(`after-close: market scan started=${r.started} running=${r.running} (${r.reason})`);
  } catch (e) {
    console.error("after-close: market scan start failed", e);
  }
}

// ── Main fetch handler ────────────────────────────────────────────────────────
export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;

    // OPTIONS preflight
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS });
    }

    // ── /api/latest ──────────────────────────────────────────────────────────
    if (pathname === "/api/latest" && request.method === "GET") {
      const [latest, regime] = await Promise.all([getLatestObservations(env.DB), getRegime(env).catch(() => null)]);
      const signals = computeSignals(latest, new Date(), regime);
      const signalMap = Object.fromEntries(signals.map((s) => [s.indicator_id, s]));
      const lastUpdate = await getLastUpdateTime(env.DB);

      const rows = ALL_INDICATOR_IDS.map((id) => {
        const o = latest[id];
        const s = signalMap[id];
        const name = INDICATOR_NAMES[id] ?? s?.title ?? id;

        let valueDisplay: string | null = null;
        if (o) {
          const v = o.value;
          if (id === "us_high_yield_spread") {
            const bp = (o.unit === "bp" || v > 30) ? v : v * 100;
            valueDisplay = (bp / 100).toFixed(2);
          } else if (id === "yc_10y_2y") {
            valueDisplay = (v >= 0 ? "+" : "") + v.toFixed(2);
          } else {
            valueDisplay = v.toFixed(2);
          }
        }

        let unitDisplay = o?.unit ?? null;
        if (id === "us_high_yield_spread" && unitDisplay === "bp") unitDisplay = "%";
        if (unitDisplay === "percent") unitDisplay = "%";

        return {
          id, name,
          as_of: o?.as_of ? o.as_of.slice(5) : null,  // "MM-DD"
          value: valueDisplay,
          unit: unitDisplay,
          source: o?.source?.replace(/ \(computed\)$/, "") ?? null,
          source_url: INDICATOR_SOURCE_URLS[id] ?? null,
          is_top: s?.top ?? false,
          is_bottom: s?.bottom ?? false,
          stale: s?.stale ?? false,
        };
      });

      const fmtSigned = (v: number, d: number) => (v >= 0 ? "+" : "") + v.toFixed(d);
      const extra = Object.entries(STRESS_SERIES_ROWS).map(([id, stressId]) => {
        const o = latest[id];
        const x = regime?.stress.find((t) => t.id === stressId);
        const v = o?.value;
        return {
          id, name: INDICATOR_NAMES[id] ?? id,
          as_of: o?.as_of ? o.as_of.slice(5) : null,
          value: v == null ? null : id === "nfci" || id === "sp500_off_high" ? fmtSigned(v, 2) : v.toFixed(2),
          unit: o?.unit === "percent" ? "%" : (o?.unit ?? null),
          source: o?.source?.replace(/ \(computed\)$/, "") ?? null,
          source_url: INDICATOR_SOURCE_URLS[id] ?? null,
          // Rate shock: each yield row shows its own rule (real +0.25 / 10Y +0.40).
          is_top: ((x?.sub ? x.sub[id] : x?.tier) ?? 0) > 0, is_bottom: false, stale: !!x?.stale,
        };
      });
      const regimeRow = regime ? [{
        id: REGIME_SERIES_ID, name: INDICATOR_NAMES[REGIME_SERIES_ID],
        as_of: latest[REGIME_SERIES_ID]?.as_of?.slice(5) ?? null,
        value: (regime.score > 0 ? "+" : regime.score < 0 ? "−" : "") + Math.abs(regime.score).toFixed(1),
        unit: null, source: "kiwiboard", source_url: null,
        is_top: regime.score < -1.5, is_bottom: regime.score >= 1.5, stale: false,
        status_text: regime.label,
      }] : [];

      return json({ rows: [...regimeRow, ...rows, ...extra], last_update: lastUpdate });
    }

    // ── /api/alerts ──────────────────────────────────────────────────────────
    if (pathname === "/api/alerts" && request.method === "GET") {
      const [latest, regime] = await Promise.all([getLatestObservations(env.DB), getRegime(env).catch(() => null)]);
      const signals = computeSignals(latest, new Date(), regime);
      return json(signals);
    }

    // ── /api/signal-log ──────────────────────────────────────────────────────
    // The last 20 setups logged from the default watchlist and the market scan, with their record.
    if (pathname === "/api/signal-log" && request.method === "GET") {
      const rows = await recentSignals(env.DB, 20).catch(() => [] as SignalRow[]);
      const closed = rows.filter((r) => r.status === "closed");
      const avg = (xs: Array<number | null>) => {
        const v = xs.filter((x): x is number => typeof x === "number");
        return v.length ? Math.round((v.reduce((a, b) => a + b, 0) / v.length) * 100) / 100 : null;
      };
      return json({
        rows,
        record: {
          closed: closed.length,
          open: rows.filter((r) => r.status === "open").length,
          pending: rows.filter((r) => r.status === "pending").length,
          wins_plan: closed.filter((r) => (r.r_plan ?? 0) > 0).length,
          avg_r_plan: avg(closed.map((r) => r.r_plan)),
          avg_r_trend: avg(closed.map((r) => r.r_trend)),
        },
      });
    }

    // ── /api/market-scan ─────────────────────────────────────────────────────
    // The latest daily scan of ~520 stocks (written to D1 by the GitHub
    // Actions job in cloudflare/scan), with a stale flag once it falls behind.
    if (pathname === "/api/market-scan" && request.method === "GET") {
      try {
        return json(await getMarketScan(env.DB));
      } catch (e) {
        console.error("/api/market-scan failed", e);
        return json({ status: null, stale: true, sessions_behind: null, rows: [], error: "unavailable" });
      }
    }

    // ── POST /api/market-scan/run ────────────────────────────────────────────
    // The Market Scan card's reload button. Starts the GitHub scan only when
    // the stored scan misses the latest closed session, at most once per 15
    // minutes (lib/scan-dispatch.ts), so anyone may press it.
    if (pathname === "/api/market-scan/run" && request.method === "POST") {
      try {
        const r = await startScanIfBehind(env, await readScanStatus(env.DB), "reload button");
        console.log(`market-scan/run: started=${r.started} running=${r.running} (${r.reason})`);
        return json(r);
      } catch (e) {
        console.error("/api/market-scan/run failed", e);
        return json({ started: false, running: false, reason: "error" });
      }
    }

    // ── /api/regime ──────────────────────────────────────────────────────────
    if (pathname === "/api/regime" && request.method === "GET") {
      // Scored by the crons after each data update (lib/regime-store.ts).
      return json(await getRegime(env));
    }

    // ── /api/indicator-history ───────────────────────────────────────────────
    if (pathname === "/api/indicator-history" && request.method === "GET") {
      const indicatorId = url.searchParams.get("indicator_id") ?? "";
      const days = Math.max(1, Math.min(parseInt(url.searchParams.get("days") ?? "3650"), 36500));

      if (!HISTORY_IDS.has(indicatorId)) {
        return err("Unknown indicator_id", 404);
      }

      const dyn = DYNAMIC_TOP[indicatorId];
      // A moving trigger also needs the rows just before the window.
      const obs = await getRecentObservations(env.DB, indicatorId, days + (dyn ? 130 : 0));
      const all = obs.map((o) => ({
        date: o.as_of,
        // D1 keeps HY in bp; the chart shows percent.
        value: indicatorId === "us_high_yield_spread" && o.unit === "bp" ? o.value / 100 : o.value,
      }));
      const cutoff = new Date(Date.now() - days * 86400 * 1000).toISOString().slice(0, 10);
      const start = dyn ? Math.max(0, all.findIndex((p) => p.date >= cutoff)) : 0;
      const series = dyn && !all.some((p) => p.date >= cutoff) ? [] : all.slice(start);
      const raw = obs[0]?.unit ?? null;
      const unit = indicatorId === REGIME_SERIES_ID ? "" : indicatorId === "us_high_yield_spread" || raw === "percent" ? "%"
        : raw && ["0-100", "index", "ratio", "score"].includes(raw) ? "" : raw;

      const th: Record<string, unknown> = { ...(INDICATOR_THRESHOLDS[indicatorId] ?? {}) };
      // The curve's top window only counts within two years of an inversion.
      if (indicatorId === "yc_10y_2y" && !(await readRegimeSnapshot(env).catch(() => null))?.yc_recently_inverted) delete th.top_zone;
      if (dyn && series.length) {
        const vals = all.map((p) => p.value);
        th.top_series = all.map((_, i) => {
          const t = dyn(vals, i);
          return t == null ? null : Math.round(t * 10000) / 10000;
        }).slice(start);
        th.top_label = "Top trigger";
      }
      return json({ indicator_id: indicatorId, unit, series, ...th });
    }

    // ── /api/symbol-search ───────────────────────────────────────────────────
    // Type-ahead for the "add a stock" boxes: "google" → GOOG …, "nvda" → NVDA.
    // With resolve=1 (Add / Enter) it also says which single listing the text
    // clearly means, so a company name or a typo never becomes an empty row.
    if (pathname === "/api/symbol-search" && request.method === "GET") {
      const q = (url.searchParams.get("q") || "").replace(/\s+/g, " ").trim().slice(0, 40);
      if (!q) return json({ q, results: [] });
      if (!allowSymbolSearch(request)) return err("Too many searches, slow down a little", 429);
      // kind=assets: crypto and futures for the Futures & Crypto table;
      // kind=all: anything with a chart, for the search box in the header.
      const asked = url.searchParams.get("kind");
      const kind: SymbolKind = asked === "assets" || asked === "all" ? asked : "stocks";
      const results = await searchSymbols(q, 8, kind);
      const resolve = url.searchParams.get("resolve") === "1";
      if (results === null && !resolve) return err("Symbol search is unavailable right now", 502);
      const body: { q: string; results: SymbolMatch[]; exact?: SymbolMatch | null; how?: string } = {
        q, results: results ?? [],
      };
      if (resolve) {
        const r = await resolveSymbol(q, results, kind);
        body.exact = r ? r.match : null;
        if (r) body.how = r.how;
      }
      const resp = json(body);
      // Matches barely change; let the browser reuse them for a few minutes.
      if (body.results.length || body.exact) resp.headers.set("Cache-Control", "public, max-age=300");
      return resp;
    }

    // ── /api/market-overview ─────────────────────────────────────────────────
    // The Futures & Crypto rows on the Global tab.
    if (pathname === "/api/market-overview" && request.method === "GET") {
      const force = url.searchParams.get("refresh") === "1";

      // Build the list of symbols to fetch. Each entry is
      // [symbolKey, yahooSym, displayName].
      const symbolPlan = new Map<string, { yahoo: string; name: string }>();
      for (const item of DEFAULT_ITEMS) {
        symbolPlan.set(item.symbol, { yahoo: item.yahoo, name: item.name });
      }
      // Crypto / futures added in the Futures & Crypto table, as Yahoo
      // symbols (ETH-USD, CL=F). Defaults already cover BTC, gold, silver.
      const defaultYahoo = new Set(DEFAULT_ITEMS.map((i) => i.yahoo));
      const extraAssets = (url.searchParams.get("assets") ?? "").split(",")
        .map((s) => s.trim().toUpperCase())
        .filter((s) => ASSET_RE.test(s) && !defaultYahoo.has(s))
        .slice(0, 30);
      for (const yahoo of extraAssets) {
        symbolPlan.set(yahoo.toLowerCase(), { yahoo, name: assetLabel(yahoo) });
      }

      // Stored rows from D1 first. A failed read (D1 down or over its daily
      // quota) falls back to fetching everything.
      let dbRows: Record<string, unknown>[] = [];
      try {
        dbRows = await getMarketOverviewRows(env.DB, [...symbolPlan.keys()]);
      } catch (e) {
        console.error("market-overview: D1 read failed", e);
      }

      const dbMap = new Map<string, Record<string, unknown>>();
      for (const r of dbRows) dbMap.set(String(r.symbol).toLowerCase(), r);

      // The cron refreshes the default rows; symbols people added are only
      // fetched here, so re-fetch those once they're 30 minutes old (crypto
      // trades all weekend). A failed re-fetch keeps the cached row.
      const defaultKeys = new Set(DEFAULT_ITEMS.map((i) => i.symbol));
      const stale = (sym: string, row: Record<string, unknown>) => {
        if (defaultKeys.has(sym)) return false;
        const t = Date.parse(String(row.updated_at ?? "").replace(" ", "T"));
        return !Number.isFinite(t) || Date.now() - t > 30 * 60 * 1000;
      };

      // Fetch missing or stale symbols from Yahoo, or all of them on Reload
      // (async, best-effort).
      const toFetch = [...symbolPlan.entries()].filter(([sym]) => {
        const row = dbMap.get(sym);
        return force || !row || stale(sym, row);
      });
      if (toFetch.length > 0) {
        const newRows = await buildMarketRows(
          toFetch.map(([sym, plan]) => ({ symbol: sym, yahoo: plan.yahoo, name: plan.name })),
        );
        for (const row of newRows) {
          const key = String(row.symbol).toLowerCase();
          if (replacesMarketRow(row, dbMap.get(key))) dbMap.set(key, row);
        }
        if (newRows.length) {
          // Cloudflare Workers terminate in-flight async work once the
          // Response is returned unless it's wrapped in ctx.waitUntil.
          // Using `void` here silently dropped the D1 write, which is why
          // the Market page would "flash fresh" on Reload and then revert
          // to the old values after a browser refresh.
          ctx.waitUntil(upsertMarketOverviewRows(env.DB, newRows)
            .catch((e) => console.error("market-overview: D1 write failed", e)));
        }
      }

      // Backfill: make sure cached rows always carry the friendly display
      // name. Older D1 rows were written with the Yahoo slug (^GSPC, GC=F,
      // BTC-USD, ...) as `name`, so a page load can now heal them in-place.
      for (const [sym, plan] of symbolPlan.entries()) {
        const row = dbMap.get(sym);
        if (!row) continue;
        const desired = plan.name;
        if (row.name !== desired) {
          row.name = desired;
        }
      }

      // Build ordered result
      const rows = [...symbolPlan.keys()].map((sym) => dbMap.get(sym)).filter(Boolean);
      return json({ rows, as_of_utc: new Date().toISOString(), refreshing: false });
    }

    // ── /api/stock-detail ────────────────────────────────────────────────────
    if (pathname === "/api/stock-detail" && request.method === "GET") {
      const symbol = url.searchParams.get("symbol") ?? "";
      const range = url.searchParams.get("range") ?? "1y";
      const validRanges = ["1mo", "3mo", "6mo", "1y", "2y", "5y"];
      const rng = validRanges.includes(range) ? range : "1y";

      const yahooSym = toYahooSymbol(symbol);
      if (!yahooSym) return err("Unknown symbol", 404);

      const points = await fetchYahooChart(yahooSym, rng, "1d");
      const series = points.map((p) => ({ date: p.date, close: p.close }));
      const latestClose = series.length ? series[series.length - 1].close : null;
      const firstClose = series.length > 1 ? series[0].close : null;
      const chgPct = latestClose && firstClose ? Math.round((latestClose / firstClose - 1) * 10000) / 100 : null;

      let articles: unknown[] = [];
      const newsTicker = newsTickerForYahooSymbol(yahooSym);
      // Crypto and futures have no Finnhub company news; Yahoo's news
      // search covers them (BTC-USD, GC=F) and needs no key.
      const assetNews = !newsTicker && ASSET_RE.test(yahooSym);
      const newsEnabled = assetNews || Boolean(env.FINNHUB_KEY);
      // The news cache is a nice-to-have: if D1 is unavailable the chart
      // still loads and the news is fetched live.
      const cachedNews = async (key: string, day: string) => {
        try { return await getNewsCacheEntry(env.DB, key, day, 3600); } catch { return null; }
      };
      const saveNews = (key: string, day: string, list: unknown[]) => {
        ctx.waitUntil(upsertNewsCache(env.DB, key, day, list as never)
          .catch((e) => console.error("stock-detail: news cache write failed", e)));
      };
      const todayStr = new Date().toISOString().slice(0, 10);
      if (assetNews) {
        const key = `asset:${yahooSym}`;
        const cached = await cachedNews(key, todayStr);
        if (cached && cached.length) {
          articles = cached;
        } else {
          // Yahoo's news search finds nothing for "BTC-USD" but plenty for
          // "Bitcoin", so crypto is searched by name; futures symbols work.
          let query = yahooSym;
          if (yahooSym.endsWith("-USD")) {
            const hit = (await searchSymbols(yahooSym, 8, "assets"))?.find((r) => r.symbol === yahooSym);
            if (hit) query = hit.name;
          }
          articles = await fetchYahooNews(query, 8);
          if (articles.length) saveNews(key, todayStr, articles);
        }
      } else if (newsEnabled && newsTicker) {
        const fromStr = new Date(Date.now() - 30 * 86400 * 1000).toISOString().slice(0, 10);
        const cached = await cachedNews(`stock:${newsTicker}`, todayStr);
        if (cached && cached.length) {
          articles = cached;
        } else {
          articles = await fetchCompanyNews(newsTicker, fromStr, todayStr, env.FINNHUB_KEY!);
          if (!articles.length) {
            articles = await fetchYahooNews(newsTicker, 8);
          }
          if (articles.length) saveNews(`stock:${newsTicker}`, todayStr, articles);
        }
      }

      return json({ symbol, yahoo: yahooSym, range: rng, latest_close: latestClose, chg_pct: chgPct, series, news: articles, news_enabled: newsEnabled, has_news: Boolean(newsTicker) || assetNews });
    }

    // ── /api/world-indices ───────────────────────────────────────────────────
    if (pathname === "/api/world-indices" && request.method === "GET") {
      const [{ fetched_at, quotes }, closes, headlines] = await Promise.all([
        loadWorldQuotes(env, ctx, url.searchParams.get("refresh") === "1"),
        loadWorldCloses(env, ctx),
        Promise.all(WORLD_INDICES.map((meta) => worldHeadlines(env, ctx, meta).catch(() => [] as unknown[]))),
      ]);
      const rows = WORLD_INDICES.map((meta, i) => {
        const q = quotes[meta.stooq];
        return {
          stooq: meta.stooq, yahoo: meta.yahoo, name: meta.name,
          country: meta.country, iso: meta.iso, lat: meta.lat, lng: meta.lng,
          close: q?.close ?? null, as_of: q?.as_of ?? null, chg_1d_pct: q?.chg_1d_pct ?? null,
          ...(q ? periodChanges(closes[meta.stooq] ?? [], q.as_of, q.close) : {}),
          ok: Boolean(q), is_sample: !q,
          // The tooltip shows three titles with their source.
          headlines: (headlines[i] as Array<{ title?: string; source?: string }>).slice(0, 3)
            .map(({ title, source }) => ({ title, source })),
        };
      });
      return json({
        rows,
        as_of_utc: new Date(fetched_at || Date.now()).toISOString(),
        refreshing: false,
        news_enabled: Boolean(env.FINNHUB_KEY),
        real_count: rows.filter((r) => r.ok).length,
        sample_count: 0,
        total: WORLD_INDICES.length,
      });
    }

    // ── /api/index-history ───────────────────────────────────────────────────
    if (pathname === "/api/index-history" && request.method === "GET") {
      const symbol = url.searchParams.get("symbol") ?? "";
      const rangeKey = url.searchParams.get("range") ?? "1y";
      const meta = getIndexMeta(symbol);
      if (!meta) return err(`Unknown symbol ${symbol}`, 404);

      const yahooRange: Record<string, string> = {
        "1m":  "1mo",
        "3m":  "3mo",
        "6m":  "6mo",
        "1y":  "1y",
        "2y":  "2y",
        "5y":  "5y",
        "all": "max",
      };
      const points = await fetchIndexDaily(meta.yahoo, yahooRange[rangeKey] ?? "1y");

      // Build series with chg_pct (daily % change)
      const series: Array<{ date: string; close: number; chg_pct: number | null }> = [];
      for (let i = 0; i < points.length; i++) {
        const chg = i > 0 ? Math.round((points[i].close / points[i - 1].close - 1) * 10000) / 100 : null;
        series.push({ date: points[i].date, close: points[i].close, chg_pct: chg });
      }

      // Compute significant moves (top 6 by |chg_pct|, gated by 1.5 * stdev)
      const significant: Array<{ date: string; close: number; chg_pct: number; news: unknown[] }> = [];
      if (series.length >= 5) {
        const valid = series
          .map((p, i) => ({ i, abs: p.chg_pct != null ? Math.abs(p.chg_pct) : -1 }))
          .filter((v) => v.abs >= 0);
        valid.sort((a, b) => b.abs - a.abs);
        const topNIdx = new Set(valid.slice(0, 6).map((v) => v.i));

        const vals = valid.map((v) => v.abs);
        const mean = vals.reduce((s, v) => s + v, 0) / vals.length;
        const variance = vals.reduce((s, v) => s + (v - mean) ** 2, 0) / Math.max(1, vals.length - 1);
        const sd = Math.sqrt(variance);
        const gate = Math.max(1.5, 1.5 * sd);

        let chosenIdx = series
          .map((p, i) => i)
          .filter((i) => topNIdx.has(i) && series[i].chg_pct != null && Math.abs(series[i].chg_pct!) >= gate);

        if (!chosenIdx.length) {
          chosenIdx = valid.slice(0, 3).map((v) => v.i);
        }
        chosenIdx.sort((a, b) => a - b);
        chosenIdx = chosenIdx.slice(0, 8);

        // Fetch news for significant dates if FINNHUB_KEY is set
        const newsEnabled = Boolean(env.FINNHUB_KEY);
        const todayStr = new Date().toISOString().slice(0, 10);
        for (const i of chosenIdx) {
          const p = series[i];
          let dayNews: unknown[] = [];
          if (newsEnabled && meta.finnhub) {
            const dateStr = p.date;
            const cacheKey = `idx-news:${meta.stooq}:${dateStr}`;
            const cached = await getNewsCacheEntry(env.DB, cacheKey, dateStr, 86400);
            if (cached) {
              dayNews = cached;
            } else {
              const from = new Date(new Date(dateStr).getTime() - 1 * 86400 * 1000).toISOString().slice(0, 10);
              const to = new Date(new Date(dateStr).getTime() + 1 * 86400 * 1000).toISOString().slice(0, 10);
              dayNews = await fetchCompanyNews(meta.finnhub, from, to, env.FINNHUB_KEY!);
              dayNews = (dayNews as unknown[]).slice(0, 3);
              ctx.waitUntil(upsertNewsCache(env.DB, cacheKey, dateStr, dayNews));
            }
          }
          significant.push({ date: p.date, close: p.close, chg_pct: p.chg_pct!, news: dayNews });
        }
      }

      return json({
        stooq: meta.stooq, name: meta.name, country: meta.country, range: rangeKey,
        series, significant,
        is_sample: false,
        news_enabled: Boolean(env.FINNHUB_KEY),
      });
    }

    // ── /api/index-news ──────────────────────────────────────────────────────
    if (pathname === "/api/index-news" && request.method === "GET") {
      const symbol = url.searchParams.get("symbol") ?? "";
      const dateStr = url.searchParams.get("date") ?? new Date().toISOString().slice(0, 10);
      const limit = Math.max(1, Math.min(parseInt(url.searchParams.get("limit") ?? "5"), 20));
      const meta = getIndexMeta(symbol);

      if (!meta) return err(`Unknown symbol ${symbol}`, 404);
      const newsEnabled = Boolean(env.FINNHUB_KEY);
      if (!newsEnabled || !meta.finnhub) {
        return json({ articles: [], symbol, date: dateStr, news_enabled: newsEnabled });
      }

      const cached = await getNewsCacheEntry(env.DB, `world:${meta.stooq}`, dateStr, 86400);
      if (cached) return json({ articles: (cached as unknown[]).slice(0, limit), symbol, date: dateStr, news_enabled: true });

      const from = new Date(new Date(dateStr).getTime() - 3 * 86400 * 1000).toISOString().slice(0, 10);
      const articles = await fetchCompanyNews(meta.finnhub, from, dateStr, env.FINNHUB_KEY!);
      ctx.waitUntil(upsertNewsCache(env.DB, `world:${meta.stooq}`, dateStr, articles));

      return json({ articles: articles.slice(0, limit), symbol, date: dateStr, news_enabled: true });
    }

    // ── /api/watchlist (GET / POST / DELETE) ────────────────────────────────
    // Used by page 05 (Watchlist) for the user-curated stock repository.
    if (pathname === "/api/watchlist") {
      if (request.method === "GET") {
        const force = url.searchParams.get("refresh") === "1" && (await allowWatchlistRefresh(request, env));
        if (url.searchParams.has("symbols")) {
          // A signed-in user's personal list: the browser reads it from
          // Supabase and only asks us to score the symbols (no identity needed).
          const entries: WatchlistRow[] = symbolList(url).map((symbol) => ({ symbol, name: null, note: null, added_at: "" }));
          return json(await scoreWatchlist(env, ctx, entries, force, true));
        }
        await seedDefaultWatchlistIfEmpty(env);
        const wl = await getWatchlist(env.DB);
        return json(await scoreWatchlist(env, ctx, wl, force, false));
      }

      if (request.method === "POST") {
        const denied = await requireAdmin(request, env);
        if (denied) return denied;
        let body: { symbol?: string; name?: string; note?: string } = {};
        try { body = await request.json(); } catch { return err("Invalid JSON body"); }
        const sym = (body.symbol || "").trim().toUpperCase();
        if (!sym || !WATCH_SYMBOL_RE.test(sym)) {
          return err("Invalid symbol");
        }
        // Only real listings: "GOOGLE" used to be saved as an empty row.
        const listing = await verifySymbol(sym);
        if (!listing) return err(`No stock or ETF found for "${sym}"`, 404);
        const name = String(body.name || (listing.name !== sym ? listing.name : "") || sym).trim().slice(0, 120);
        await addWatchlistSymbol(
          env.DB, sym, name,
          String(body.note || "").trim().slice(0, 500) || null,
        );
        // Pre-warm metrics so the row shows up populated.
        ctx.waitUntil((async () => {
          for (const { metrics: m } of await scoreSymbols([{ symbol: sym, name }], await loadWatchContext(env))) {
            await upsertWatchlistMetrics(env.DB, [{ symbol: sym, focus_score: m.focus_score ?? 0, payload: m }]);
          }
        })());
        return json({ ok: true, symbol: sym });
      }

      if (request.method === "DELETE") {
        const denied = await requireAdmin(request, env);
        if (denied) return denied;
        const sym = (url.searchParams.get("symbol") || "").trim().toUpperCase();
        if (!sym) return err("Missing symbol");
        await removeWatchlistSymbol(env.DB, sym);
        return json({ ok: true });
      }
    }

    // ── /api/watchlist/refresh ──────────────────────────────────────────────
    if (pathname === "/api/watchlist/refresh" && request.method === "POST") {
      const denied = await requireAdmin(request, env);
      if (denied) return denied;
      const { wrote } = await refreshWatchlistMetrics(env);
      return json({ ok: true, wrote });
    }

    // ── /api/push/test ───────────────────────────────────────────────────────
    // "Send test notification" in the Alerts dialog: pushes the current
    // regime to the caller's own devices only (once a minute per user).
    if (pathname === "/api/push/test" && request.method === "POST") {
      const user = await getSupabaseUser(request, env);
      if (!user) return err("Sign in required", 401);
      if (!pushConfigured(env)) return err("Push isn't configured on the server yet", 503);
      if (!(await allowOncePer(env, `ratelimit:pushtest:${user.id}`, 60))) {
        return err("Please wait a minute before sending another test", 429);
      }
      const targets = await sbSelect<AlertTarget[]>(
        env, `push_subscriptions?user_id=eq.${encodeURIComponent(user.id)}&select=user_id,endpoint,p256dh,auth`,
      );
      if (!targets.length) return err("No device is subscribed for this account yet", 404);
      const msg = regimeMessage(await currentRegime(env), null);
      const r = await deliver(env, targets, { ...msg, title: `Test · ${msg.title}`, body: "Alerts work on this device." }, "test");
      return json({ ok: r.delivered > 0, devices: targets.length, ...r });
    }

    // ── /api/account (DELETE) ────────────────────────────────────────────────
    // "Delete account" in Settings. Only ever deletes the caller's own account
    // (the id comes from their verified token); data goes with it by cascade.
    if (pathname === "/api/account" && request.method === "DELETE") {
      const user = await getSupabaseUser(request, env);
      if (!user) return err("Sign in required", 401);
      if (!supabaseAdminConfigured(env)) return err("Account deletion isn't configured on the server", 503);
      if (!(await allowOncePer(env, `ratelimit:acctdel:${user.id}`, 30))) {
        return err("Please wait a moment and try again", 429);
      }
      try {
        await sbDeleteUser(env, user.id);
      } catch (e) {
        console.error("delete account:", e);
        return err("Could not delete the account, please try again later", 502);
      }
      return json({ deleted: true });
    }

    // ── /api/me ──────────────────────────────────────────────────────────────
    // Lets the page know whether the signed-in user is the site admin (and so
    // edits the default watchlist) or a regular user with a personal list.
    if (pathname === "/api/me" && request.method === "GET") {
      const user = await getSupabaseUser(request, env);
      if (!user) return err("Not signed in", 401);
      return json({ email: user.email, admin: isAdmin(user, env) });
    }

    // ── /api/watchlist/reorder ──────────────────────────────────────────────
    // Persist the user's manual drag order. Body: { order: ["NVDA", ...] }.
    if (pathname === "/api/watchlist/reorder" && request.method === "POST") {
      const denied = await requireAdmin(request, env);
      if (denied) return denied;
      const body = await request.json().catch(() => ({})) as { order?: unknown };
      const order = Array.isArray(body.order)
        ? body.order.map((s) => String(s).toUpperCase()).filter(Boolean)
        : [];
      if (order.length) await reorderWatchlist(env.DB, order);
      return json({ ok: true, count: order.length });
    }

    // ── /api/market-timing ──────────────────────────────────────────────────
    // SPY + QQQ trend gauge shown at the top of page 05.
    if (pathname === "/api/market-timing" && request.method === "GET") {
      const tiles = [["SPY", "S&P 500 · SPY"], ["QQQ", "Nasdaq 100 · QQQ"], ["DIA", "Dow 30 · DIA"]];
      const bars = await fetchDailyBars(tiles.map(([symbol]) => symbol), "1y");
      const rows = tiles.map(([symbol, name]) => buildMarketTiming(symbol, name, bars.get(symbol)));
      return json({ rows, as_of_utc: new Date().toISOString() });
    }

    // ── /api/market-news ────────────────────────────────────────────────────
    // General market headlines for the News page. Tries Finnhub first, then
    // falls back to Yahoo Finance (no key needed). Cached 30 min in D1; if D1
    // is unavailable the headlines are fetched live.
    if (pathname === "/api/market-news" && request.method === "GET") {
      const todayStr = new Date().toISOString().slice(0, 10);
      const cached = await getNewsCacheEntry(env.DB, "market:general:v4", todayStr, 1800).catch(() => null);
      if (cached && cached.length) return json({ articles: cached, news_enabled: true });

      let articles: unknown[] = [];
      if (env.FINNHUB_KEY) {
        articles = await fetchGeneralNews("general", env.FINNHUB_KEY, MARKET_NEWS_COUNT);
      }
      if (!articles.length) {
        // Aggregate broad-market headlines across a few index queries, then
        // de-duplicate by title and order newest-first.
        const settled = await Promise.allSettled([
          fetchYahooNews("S&P 500", 8),
          fetchYahooNews("Nasdaq", 8),
          fetchYahooNews("Dow Jones", 6),
          fetchYahooNews("Federal Reserve", 6),
        ]);
        const seen = new Set<string>();
        const merged: Array<{ title: string; ts: number }> = [];
        for (const r of settled) {
          if (r.status !== "fulfilled") continue;
          for (const a of r.value) {
            const key = a.title.toLowerCase();
            if (seen.has(key)) continue;
            seen.add(key);
            merged.push(a);
          }
        }
        merged.sort((x, y) => (y.ts || 0) - (x.ts || 0));
        articles = merged.slice(0, MARKET_NEWS_COUNT);
      }
      if (articles.length) {
        ctx.waitUntil(upsertNewsCache(env.DB, "market:general:v4", todayStr, articles)
          .catch((e) => console.error("market-news: cache write failed", e)));
      }
      return json({ articles, news_enabled: true });
    }

    // ── /api/list-news?symbols= ─────────────────────────────────────────────
    // The newest story on each stock of the visitor's watchlist (News page).
    if (pathname === "/api/list-news" && request.method === "GET") {
      return json(await newestStories(env.DB, symbolList(url), (work) => ctx.waitUntil(work)));
    }

    // ── /api/earnings?symbols= ──────────────────────────────────────────────
    // Reports of the next six weeks: the watchlist's and the index members'.
    if (pathname === "/api/earnings" && request.method === "GET") {
      const today = nyClock().date;
      if (!env.FINNHUB_KEY) return json({ today, rows: [], pending: 0 });
      return json({ today, ...await upcomingEarnings(env.DB, env.FINNHUB_KEY, symbolList(url), today, (work) => ctx.waitUntil(work)) });
    }

    // ── /api/stock-analysis ─────────────────────────────────────────────────
    // Full bars + EMA/volume overlays + pattern annotation for the detail
    // chart on page 05. Symbol here is a raw Yahoo ticker (no .US suffix).
    // Supports daily, weekly and intraday (30m / 60m) timeframes.
    if (pathname === "/api/stock-analysis" && request.method === "GET") {
      const symbol = (url.searchParams.get("symbol") || "").trim().toUpperCase();
      if (!symbol) return err("Missing symbol");

      // Timeframe presets keep the front-end honest about Yahoo's range/
      // interval pairings (intraday windows are short).
      const tf = url.searchParams.get("tf") || "d1y";
      const TF: Record<string, { range: string; interval: string }> = {
        m30: { range: "1mo", interval: "30m" },
        h1:  { range: "3mo", interval: "60m" },
        d6m: { range: "6mo", interval: "1d" },
        d1y: { range: "1y",  interval: "1d" },
        d2y: { range: "2y",  interval: "1d" },
        w1:  { range: "5y",  interval: "1wk" },
      };
      const preset = TF[tf] || TF.d1y;

      // A chart a day short is still better than none.
      const daily = async (range: string) =>
        (await fetchDailyBars([symbol], range)).get(symbol) ?? fetchYahooOHLCV(symbol, range, "1d");
      const bars = preset.interval === "1d" ? await daily(preset.range) : await fetchYahooOHLCV(symbol, preset.range, preset.interval);
      if (!bars.length) return json({ symbol, tf, interval: preset.interval, bars: [], metrics: null });

      const closes = bars.map((b) => b.close);
      const e8 = ema(closes, 8);
      const e21 = ema(closes, 21);
      const e50 = ema(closes, 50);

      // Metrics (ADR/ATR/RSI/patterns/stops) are ALWAYS computed on daily bars
      // over a 2y window, regardless of the chart timeframe, so the swing plan
      // stays consistent when the user flips to weekly / intraday views.
      const [dailyBars, wctx] = await Promise.all([daily("2y"), loadWatchContext(env)]);
      const scored = dailyBars.length ? dailyBars : bars;
      const metrics = computeMetrics(symbol, scored, metricsContext(wctx, symbol, lastBarComplete(scored)));

      return json({
        symbol, tf, interval: preset.interval,
        bars: bars.map((b, i) => ({
          date: b.date, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume,
          ema8: e8[i], ema21: e21[i], ema50: e50[i],
        })),
        metrics,
      });
    }

    // ── /api/bars ───────────────────────────────────────────────────────────
    // Candles for the stock charts: raw Yahoo symbol (NVDA, ^GSPC, BTC-USD,
    // ES=F), tf = 5m, 15m, 30m, 1h, 1d, 1w or 1m; the page adds up the other
    // periods from these. No database; one to three Yahoo
    // requests (weeks and months check the daily bars for missing sessions).
    if (pathname === "/api/bars" && request.method === "GET") {
      const symbol = (url.searchParams.get("symbol") || "").trim().toUpperCase();
      if (!/^[A-Z0-9^][A-Z0-9.=^-]{0,14}$/.test(symbol)) return err("Unknown symbol");
      const tf = url.searchParams.get("tf") || "1d";
      const index = WORLD_INDICES.find((m) => m.yahoo === symbol);
      const isIndex = Boolean(index) || symbol.startsWith("^");
      const series = await fetchChartSeries(symbol, tf).catch((e) => {
        console.error("/api/bars failed", symbol, tf, e);
        return null;
      });
      if (!series) return err("Prices are unavailable right now", 502);
      // label: what the site calls it ("S&P 500", "VIX", "NVDA", "BTC").
      const asset = symbol.endsWith("=F") ? "FUTURE" : symbol.endsWith("-USD") ? "CRYPTOCURRENCY" : null;
      return json({
        symbol, tf, index: isIndex, ...series,
        name: index?.name ?? (asset ? cleanAssetName(series.name, asset) : series.name),
        label: index?.name ?? symbol.replace(/^\^|-USD$|=[FX]$/g, ""),
      });
    }

    // ── /api/refresh (manual trigger, rate-limited per IP: 1 per 10 min) ────
    if (pathname === "/api/refresh" && request.method === "POST") {
      const clientIp = request.headers.get("CF-Connecting-IP") || "unknown";
      const rlKey = `ratelimit:refresh:${clientIp}`;
      const COOLDOWN_SECONDS = 10 * 60;

      const prev = await env.DB.prepare(
        "SELECT value FROM kv_store WHERE key = ?"
      ).bind(rlKey).first<{ value: string }>();
      if (prev) {
        const lastTs = parseInt(prev.value, 10) || 0;
        const elapsed = Math.floor(Date.now() / 1000) - lastTs;
        if (elapsed < COOLDOWN_SECONDS) {
          const wait = COOLDOWN_SECONDS - elapsed;
          const h = Math.floor(wait / 3600);
          const m = Math.ceil((wait % 3600) / 60);
          return err(`Rate limited. Try again in ${h}h ${m}m.`, 429);
        }
      }

      const nowTs = String(Math.floor(Date.now() / 1000));
      await env.DB.prepare(
        "INSERT INTO kv_store (key, value, updated_at) VALUES (?, ?, datetime('now')) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at"
      ).bind(rlKey, nowTs).run();

      let refreshOk: boolean | string[] = false;
      let errors: string[] = [];
      let wrote = 0;
      try {
        const r = await fetchAllProviders(env);
        refreshOk = r.ok;
        errors = r.err;
        await upsertObservations(env.DB, r.observations);
        wrote = r.observations.length;
      } catch (e) {
        console.error("/api/refresh: fetchAllProviders/upsert failed", e);
        errors = [...errors, String(e)];
      }

      // Also refresh the market_overview cache so the header "Update"
      // button brings Futures & Crypto / default Stocks forward in
      // addition to the macro indicators.
      let marketWrote = 0;
      try {
        const freshRows = await buildMarketRows(DEFAULT_ITEMS);
        if (freshRows.length) {
          await upsertMarketOverviewRows(env.DB, freshRows);
          marketWrote = freshRows.length;
        }
      } catch (e) {
        console.error("/api/refresh: market_overview refresh failed", e);
        errors = [...errors, `market_overview: ${String(e)}`];
      }

      try { await refreshRegimeSnapshot(env); } catch (e) {
        console.error("/api/refresh: regime snapshot failed", e);
      }

      // Always advance the heartbeat so the UI's "Last Updated" stamp
      // moves even if upstream sources errored.
      try { await setLastCronRun(env.DB); } catch (e) {
        console.error("/api/refresh: setLastCronRun failed", e);
      }
      return json({ ok: refreshOk, err: errors, wrote, market_wrote: marketWrote });
    }

    // ── /api/status ──────────────────────────────────────────────────────────
    if (pathname === "/api/status" && request.method === "GET") {
      const lastUpdate = await getLastUpdateTime(env.DB);
      return json({
        ok: true,
        last_update: lastUpdate,
        news_enabled: Boolean(env.FINNHUB_KEY),
        fred_enabled: Boolean(env.FRED_API_KEY),
      });
    }

    return err("Not found", 404);
  },

  // ── Cron Trigger ─────────────────────────────────────────────────────────
  async scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    // Each run logs its outbound requests against the free plan's 50.
    const logRequests = (label: string) => ({ requests }: { requests: number | null }) =>
      console.log(`${label}: outbound requests=${requests ?? "n/a"}/50`);
    if (cronTime(controller.cron) === cronTime(AFTER_CLOSE_CRON)) {
      ctx.waitUntil(countSubrequests(() => runAfterCloseJobs(env)).then(logRequests("after-close")));
      return;
    }
    ctx.waitUntil(
      countSubrequests(async () => {
        const t0 = Date.now();
        console.log(`scheduled: tick @ ${new Date().toISOString()}`);

        // 1) Write the heartbeat FIRST. Earlier this lived at the bottom,
        //    so any wall-time/CPU overrun in the upstream fetches would
        //    silently drop the heartbeat write and the dashboard's
        //    "Last Updated" timestamp would never move on a tick that
        //    timed out. Doing it first means the timestamp tracks the
        //    cron schedule itself, not the success of every scraper.
        try {
          await setLastCronRun(env.DB);
          console.log(`scheduled: heartbeat written (+${Date.now() - t0}ms)`);
        } catch (e) {
          console.error("scheduled: setLastCronRun (early) failed", e);
        }

        // 2) Pull every macro provider into D1 (best-effort). Daily sources
        //    are skipped until DAILY_SOURCE_HOURS after their last success.
        try {
          const lastOk = await readJsonKv(env, DAILY_SOURCE_KEY).catch(() => ({} as Record<string, number>));
          const due = (name: string) =>
            !DAILY_SOURCES.has(name) || Date.now() - (lastOk[name] ?? 0) >= DAILY_SOURCE_HOURS * 3600_000;
          const { ok, err, observations, counts } = await fetchAllProviders(env, due);
          await upsertObservations(env.DB, observations);
          const fetchedDaily = [...DAILY_SOURCES].filter((name) => (counts[name] ?? 0) > 0);
          if (fetchedDaily.length) {
            for (const name of fetchedDaily) lastOk[name] = Date.now();
            await writeJsonKv(env, DAILY_SOURCE_KEY, lastOk);
          }
          console.log(
            `scheduled: providers ok=${ok.length} err=${err.length} ` +
              `wrote=${observations.length} daily=[${Object.keys(counts).filter((n) => DAILY_SOURCES.has(n)).join(",")}] (+${Date.now() - t0}ms)`,
          );
          if (err.length) console.error("scheduled: provider errors:", err);
        } catch (e) {
          console.error("scheduled: fetchAllProviders/upsert failed", e);
        }

        // 2b) Re-score the regime on the indicators just stored, then the
        //     regime-change push alerts on that score.
        try {
          const regime = await refreshRegimeSnapshot(env);
          console.log(`scheduled: ${await checkRegimeAlert(env, regime)} (+${Date.now() - t0}ms)`);
        } catch (e) {
          console.error("scheduled: regime / alert failed", e);
        }

        // 3) Refresh the market_overview cache (Futures & Crypto).
        //    Without this, /api/market-overview keeps returning the
        //    first-ever snapshot — the endpoint only re-fetches *missing*
        //    symbols, so rows never age forward until a user hits Reload.
        try {
          const fresh = await buildMarketRows(DEFAULT_ITEMS);   // 1 request
          if (fresh.length) await upsertMarketOverviewRows(env.DB, fresh);
          console.log(
            `scheduled: market_overview wrote=${fresh.length} ` +
              `(+${Date.now() - t0}ms)`,
          );
        } catch (e) {
          console.error("scheduled: market_overview refresh failed", e);
        }

        // 3b) Re-score the user watchlist (page 05). This is what lets the
        //     "Special Focus" list surface volume surges, pattern breakouts,
        //     etc. without the user having to open the page first.
        try {
          const open = usMarketWindowOpen();
          const r = await refreshWatchlistMetrics(env, {
            max: watchlistBudget(),
            minAgeSec: open ? WATCHLIST_MIN_AGE_OPEN_SEC : WATCHLIST_MIN_AGE_CLOSED_SEC,
          });
          console.log(`scheduled: watchlist wrote=${r.wrote}/${r.due} of ${r.total} (${open ? "market open" : "market closed"}) signals +${r.added} graded=${r.graded} buy-point alerts: ${r.alerts} (+${Date.now() - t0}ms)`);
        } catch (e) {
          console.error("scheduled: watchlist refresh failed", e);
        }

        // 3c) Keep the free-tier Supabase project awake. Supabase pauses free
        //     projects after 7 days without traffic, which would break Google
        //     sign-in after a quiet week. One tiny read a day (03:00 UTC tick).
        const nowUtc = new Date();
        if (env.SUPABASE_URL && env.SUPABASE_ANON_KEY && nowUtc.getUTCHours() === 3 && nowUtc.getUTCMinutes() < 30) {
          try {
            const resp = await fetch(
              `${env.SUPABASE_URL.replace(/\/+$/, "")}/rest/v1/watchlist_items?select=symbol&limit=1`,
              { headers: { apikey: env.SUPABASE_ANON_KEY }, signal: AbortSignal.timeout(5000) },
            );
            // 401 is expected (anon can't read the table) and still counts as traffic.
            console.log(`scheduled: supabase keep-alive HTTP ${resp.status}`);
          } catch (e) {
            console.error("scheduled: supabase keep-alive failed", e);
          }
        }

        // 4) Final heartbeat. Most ticks reach here; this updates the
        //    timestamp to the actual *completion* time so the dashboard
        //    "Last Updated" reflects when the latest data really landed.
        try {
          await setLastCronRun(env.DB);
        } catch (e) {
          console.error("scheduled: setLastCronRun (final) failed", e);
        }

        console.log(`scheduled: done in ${Date.now() - t0}ms`);
      }).then(logRequests("scheduled")),
    );
  },
} satisfies ExportedHandler<Env>;
