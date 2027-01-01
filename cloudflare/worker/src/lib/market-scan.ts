import type { D1Database } from "@cloudflare/workers-types";
import type { ScreenMeta, ScreenResult, WatchMetrics } from "./analysis";
import { FOCUS_MIN, leadSetup } from "./analysis";
import { NDX_MEMBERS } from "./breadth";
import { isSession, nyClock } from "./market-clock";
import { MIN_RANGE } from "./screens";
import { SP500_MEMBERS } from "./sp500";

// ── Daily market scan (Watchlist v2 Phase 4; v3 since 2026-12) ──────────────
// After each US close a GitHub Actions job (cloudflare/scan/market-scan.ts)
// runs this Worker's own rules (computeMetrics, detectSetups, screens) on
// every S&P 500 and Nasdaq 100 stock plus every US stock with a $500M market
// cap that trades $20M a day (from Yahoo's screener). It stores, per stock,
// one D1 `market_scan` row: its setup or base near the pivot (the Trade
// Plan's choice) and/or its Leaders / Momentum screen result. Industry
// themes, the momentum breadth and each stock's market cap and shares go
// into kv_store; /api/market-scan serves the latest scan to the Watchlist
// page, and the Worker reads the market caps to run the screens on
// watchlist names.

/** S&P 500 and Nasdaq 100 members (≈ 520 names): every setup counts here. */
export const SCAN_UNIVERSE: readonly string[] = [...new Set([...SP500_MEMBERS, ...NDX_MEMBERS])].sort();

export const SCAN_STATUS_KEY = "market_scan:last";
export const SCAN_THEMES_KEY = "market_scan:themes";
export const SCAN_META_KEY = "market_scan:meta";
export const SCAN_INDUSTRY_KEY = "market_scan:industries";
/** Scans older than this many days are deleted when a new one is stored. */
export const SCAN_KEEP_DAYS = 90;
/** "Scan stale" once more than this many sessions have closed since the last scan. */
export const SCAN_STALE_SESSIONS = 2;

const MIN_DOLLAR_VOL = 2e7;   // the backtest's liquidity floor, as in signal-log.ts
const MIN_PRICE = 10;

export interface ScanCandidate {
  symbol: string;
  score: number;               // Special Focus score (≥ 4 is Special Focus)
  setup: "EP" | "TIGHT_PB" | "PB21" | "IPO" | "BASE";
  label: string;
  entry_type: "close" | "stop";
  state: "ready" | "triggered" | "forming";
  buy: number;                 // setup trigger or base pivot (the close for an EP bought at the close)
  stop: number;
  risk_pct: number;
  stress: boolean;             // a pullback under market stress ≥ 2: shown, but it doesn't score
  price: number | null;
  chg_1d_pct: number | null;
  adr_pct: number | null;
  tags: string[];              // focus_reasons
}

/** A stock passing the Leaders or Momentum screen after the close (scan v3). */
export interface ScreenRow {
  symbol: string;
  leader: boolean;
  momentum: boolean;
  industry: string | null;
  price: number | null;
  chg_1d_pct: number | null;
  chg_3m_pct: number | null;
  rsi12: number | null;
  adr_pct: number | null;
  dollar_vol20: number | null;
  market_cap: number | null;
  score: number;               // Special Focus score (setup or base points + screen points)
  setup: string | null;        // its Market Scan setup, if it has one
}

/** An industry where several stocks pass the momentum screen at once. */
export interface ScanTheme {
  industry: string;
  sector: string | null;
  count: number;               // names passing the momentum screen
  liquid: number;              // its stocks trading $20M a day at $5 or more
  prev: number | null;         // the same count 10 sessions earlier
  leaders: number;             // of them, Leaders
  names: string[];             // strongest 3-month change first, at most 8
}

export interface ScanThemes {
  scan_date: string;
  breadth: number | null;      // % of liquid stocks in a momentum uptrend (RSI12 ≥ 60, above the 50-day SMA and 21 EMA)
  breadth_prev: number | null; // the same 10 sessions earlier
  themes: ScanTheme[];
}

/** An industry is a theme with at least this many momentum names, and this share of its liquid stocks. */
export const THEME_MIN_NAMES = 4;
export const THEME_MIN_SHARE = 0.25;
/** Liquid, for the themes' and the breadth's denominators: $20M a day at $5 or more. */
export const LIQUID_MIN = { dollarVol: 20e6, price: 5 } as const;
/** Sessions back for the themes' and the breadth's earlier reading. */
export const THEME_LOOKBACK = 10;

export interface ThemeInput {
  symbol: string;
  industry: string | null;
  sector: string | null;
  price: number | null;        // close on the scanned session
  now: ScreenResult;
  prevPrice: number | null;    // close THEME_LOOKBACK sessions earlier
  prev: ScreenResult | null;
}

const isLiquid = (s: ScreenResult | null, px: number | null) =>
  !!s && (s.dollar_vol20 ?? 0) >= LIQUID_MIN.dollarVol && (px ?? 0) >= LIQUID_MIN.price;

/**
 * Bottom-up themes: industries where at least THEME_MIN_NAMES stocks, and
 * THEME_MIN_SHARE of the industry's liquid stocks, pass the momentum screen
 * on the same day. In the 2018–2026 study momentum names in such industries
 * beat the liquid average by +1.2% over 60 sessions (others +0.2%), but a
 * theme did not improve the setups' trades, so themes are context only.
 */
export function buildThemes(scanDate: string, items: ThemeInput[]): ScanThemes {
  const by = new Map<string, { sector: string | null; liquid: number; mom: ThemeInput[]; prev: number; leaders: number }>();
  let liq = 0, trend = 0, liqPrev = 0, trendPrev = 0;
  for (const x of items) {
    if (isLiquid(x.now, x.price)) { liq++; if (x.now.trend) trend++; }
    if (isLiquid(x.prev, x.prevPrice)) { liqPrev++; if (x.prev?.trend) trendPrev++; }
    if (!x.industry) continue;
    let g = by.get(x.industry);
    if (!g) { g = { sector: x.sector, liquid: 0, mom: [], prev: 0, leaders: 0 }; by.set(x.industry, g); }
    if (isLiquid(x.now, x.price)) g.liquid++;
    if (x.now.momentum) { g.mom.push(x); if (x.now.leader) g.leaders++; }
    if (x.prev?.momentum) g.prev++;
  }
  const themes: ScanTheme[] = [];
  for (const [industry, g] of by) {
    if (g.mom.length < THEME_MIN_NAMES || g.mom.length < THEME_MIN_SHARE * Math.max(g.liquid, g.mom.length)) continue;
    const names = [...g.mom].sort((a, b) => (b.now.chg_3m_pct ?? -1e9) - (a.now.chg_3m_pct ?? -1e9)).slice(0, 8).map((x) => x.symbol);
    themes.push({ industry, sector: g.sector, count: g.mom.length, liquid: g.liquid, prev: liqPrev ? g.prev : null, leaders: g.leaders, names });
  }
  themes.sort((a, b) => b.count - a.count || b.count / Math.max(1, b.liquid) - a.count / Math.max(1, a.liquid) || (a.industry < b.industry ? -1 : 1));
  const pct = (k: number, n: number) => (n ? Math.round((k / n) * 1000) / 10 : null);
  return { scan_date: scanDate, breadth: pct(trend, liq), breadth_prev: pct(trendPrev, liqPrev), themes };
}

export interface ScanStatus {
  scan_date: string;           // the finished session that was scanned
  finished_at: string;         // ISO time
  universe: number;
  scanned: number;             // symbols with bars for that session
  failed: number;              // no bars after retries
  candidates: number;
  logged: number;              // new signal_log rows (source "scan")
  graded: number;              // "scan" rows re-graded
  stress: number | null;       // regime v2 stress count the scores used
  seconds: number;
  leaders?: number;            // scan v3: stocks passing each screen
  momentum?: number;
  themes?: number;
  rules?: number;              // RULES in analysis.ts it ran with
}

/** What one market_scan row holds since v3; older rows are a bare ScanCandidate. */
export interface StoredScanRow {
  v: 3;
  c: ScanCandidate | null;
  s: ScreenRow | null;
}

/** False for a stock that hardly moves, as one being taken over (MIN_RANGE in screens.ts). */
export const moves = (m: WatchMetrics) => (m.screen?.range_pct ?? MIN_RANGE) >= MIN_RANGE;

/**
 * The scan's entry for one stock, or null: the same choice as the Trade Plan
 * card makes for a watchlist name. Its lead setup (a pullback paused by
 * market stress only when it is the only one), else a Special Focus base
 * whose pivot is within reach. Outside the S&P 500 and Nasdaq 100 (`core`
 * false) only an IPO base counts: other setups there had no edge, screen or
 * not (scan v3 study, docs/algorithm-v2-plan.md). None for a stock that hardly moves.
 */
export function scanCandidate(m: WatchMetrics, core = true): ScanCandidate | null {
  if (!m.ok || m.price == null || !moves(m)) return null;
  const common = {
    symbol: m.symbol, score: m.focus_score, price: m.price, chg_1d_pct: m.chg_1d_pct,
    adr_pct: m.adr_pct, tags: m.focus_reasons,
  };
  const lead = leadSetup((m.setups ?? []).filter((x) => core || x.code === "IPO"));
  if (lead) {
    const buy = lead.entry_type === "close" ? m.price : lead.trigger;
    return {
      ...common, setup: lead.code, label: lead.label, entry_type: lead.entry_type, state: lead.state,
      buy, stop: lead.stop, risk_pct: lead.risk_pct, stress: lead.stress_warning,
    };
  }
  const liquid = (m.dollar_vol ?? 0) >= MIN_DOLLAR_VOL && m.price >= MIN_PRICE;
  if (core && m.plan_kind === "breakout" && m.focus_score >= FOCUS_MIN && liquid &&
      m.entry != null && m.stop != null && m.stop_pct != null) {
    return {
      ...common, setup: "BASE", label: m.plan_label ?? "Base breakout", entry_type: "stop", state: "ready",
      buy: m.entry, stop: m.stop, risk_pct: m.stop_pct, stress: false,
    };
  }
  return null;
}

/** Page order: paused pullbacks last, then the highest score, then the widest daily range. */
export function sortCandidates(rows: ScanCandidate[]): ScanCandidate[] {
  return [...rows].sort((a, b) =>
    Number(a.stress) - Number(b.stress) || b.score - a.score ||
    (b.adr_pct ?? 0) - (a.adr_pct ?? 0) || (a.symbol < b.symbol ? -1 : 1));
}

/**
 * Sessions closed since `scanDate`, up to `now` in New York. Today counts from
 * 20:00, which leaves the after-close job (and its retry) time to run.
 */
export function sessionsSince(scanDate: string, now = new Date()): number {
  const ny = nyClock(now);
  const start = Date.parse(scanDate + "T00:00:00Z");
  const today = Date.parse(ny.date + "T00:00:00Z");
  if (!Number.isFinite(start) || !Number.isFinite(today)) return 0;
  let n = 0;
  for (let t = start + 864e5; t <= today; t += 864e5) {
    if (!isSession(new Date(t).toISOString().slice(0, 10))) continue;
    if (t === today && ny.minutes < 20 * 60) continue;
    n++;
  }
  return n;
}

export interface MarketScanResponse {
  status: ScanStatus | null;
  stale: boolean;
  sessions_behind: number | null;
  rows: ScanCandidate[];
  screens: ScreenRow[] | null;   // null for a scan from before v3
  themes: ScanThemes | null;
}

/** Leaders first, then the strongest 3-month change. */
export function sortScreens(rows: ScreenRow[]): ScreenRow[] {
  return [...rows].sort((a, b) =>
    Number(b.leader) - Number(a.leader) || (b.chg_3m_pct ?? -1e9) - (a.chg_3m_pct ?? -1e9) || (a.symbol < b.symbol ? -1 : 1));
}

/** One stock's screen row from its metrics, or null when it passes neither screen. */
export function screenRow(m: WatchMetrics, industry: string | null, setup: string | null): ScreenRow | null {
  const s = m.screen;
  if (!m.ok || !s || !(s.leader || s.momentum)) return null;
  return {
    symbol: m.symbol, leader: s.leader, momentum: s.momentum, industry, price: m.price, chg_1d_pct: m.chg_1d_pct,
    chg_3m_pct: s.chg_3m_pct, rsi12: s.rsi12, adr_pct: m.adr_pct, dollar_vol20: s.dollar_vol20,
    market_cap: s.market_cap, score: m.focus_score, setup,
  };
}

/** The status row of the latest stored scan, or null. */
export async function readScanStatus(db: D1Database): Promise<ScanStatus | null> {
  const kv = await db.prepare("SELECT value FROM kv_store WHERE key = ?").bind(SCAN_STATUS_KEY)
    .first<{ value: string }>();
  try {
    const status = kv ? JSON.parse(kv.value) as ScanStatus : null;
    return status?.scan_date ? status : null;
  } catch {
    return null;
  }
}

// The day's rows change once per scan, so an isolate keeps the parsed copy
// for the scan it last read (a few hundred rows per read otherwise).
let scanCache: { finished: string; rows: ScanCandidate[]; screens: ScreenRow[]; themes: ScanThemes | null } | null = null;

/** The latest stored scan: the status row, that day's rows (a few hundred) and its themes. */
export async function getMarketScan(db: D1Database, now = new Date()): Promise<MarketScanResponse> {
  const status = await readScanStatus(db);
  if (!status) return { status: null, stale: true, sessions_behind: null, rows: [], screens: [], themes: null };

  if (!scanCache || scanCache.finished !== status.finished_at) {
    const [res, th] = await db.batch([
      db.prepare("SELECT payload_json FROM market_scan WHERE scan_date = ?").bind(status.scan_date),
      db.prepare("SELECT value FROM kv_store WHERE key = ?").bind(SCAN_THEMES_KEY),
    ]);
    const rows: ScanCandidate[] = [];
    const screens: ScreenRow[] = [];
    for (const r of res.results as Array<{ payload_json: string }>) {
      try {
        const p = JSON.parse(r.payload_json) as StoredScanRow | ScanCandidate;
        if ("v" in p && p.v === 3) {
          if (p.c) rows.push(p.c);
          if (p.s) screens.push(p.s);
        } else {
          rows.push(p as ScanCandidate);
        }
      } catch { /* skip a bad row */ }
    }
    let themes: ScanThemes | null = null;
    try {
      const v = (th.results[0] as { value?: string } | undefined)?.value;
      const t = v ? JSON.parse(v) as ScanThemes : null;
      themes = t && t.scan_date === status.scan_date ? t : null;
    } catch { themes = null; }
    scanCache = { finished: status.finished_at, rows: sortCandidates(rows), screens: sortScreens(screens), themes };
  }
  const behind = sessionsSince(status.scan_date, now);
  return {
    status, stale: behind > SCAN_STALE_SESSIONS, sessions_behind: behind,
    // A scan from before v3 ran no screens: null, not an empty list.
    rows: scanCache.rows, screens: status.momentum != null ? scanCache.screens : null, themes: scanCache.themes,
  };
}

// ── Market caps for the screens ─────────────────────────────────────────────
// The scan stores every scanned stock's market cap ($M) and shares (thousands)
// in one kv row, so the Worker can run the Leaders / Momentum screens on
// watchlist names: {scan_date, caps: {SYM: [cap_m, shares_k]}} (≈ 50 KB).

export interface ScanMetaRow { scan_date: string; caps: Record<string, [number, number | null]> }

let metaCache: { at: number; map: Map<string, ScreenMeta> } | null = null;
const META_TTL_MS = 15 * 60 * 1000;

/** Market cap and shares per symbol from the latest scan (empty before the first v3 scan). */
export async function readScanMeta(db: D1Database): Promise<Map<string, ScreenMeta>> {
  if (metaCache && Date.now() - metaCache.at < META_TTL_MS) return metaCache.map;
  const map = new Map<string, ScreenMeta>();
  try {
    const row = await db.prepare("SELECT value FROM kv_store WHERE key = ?").bind(SCAN_META_KEY).first<{ value: string }>();
    const meta = row ? JSON.parse(row.value) as ScanMetaRow : null;
    for (const [sym, [capM, sharesK]] of Object.entries(meta?.caps ?? {})) {
      map.set(sym, { market_cap: capM * 1e6, shares: sharesK == null ? null : sharesK * 1e3 });
    }
  } catch { /* keep it empty: the screens then don't pass */ }
  metaCache = { at: Date.now(), map };
  return map;
}
