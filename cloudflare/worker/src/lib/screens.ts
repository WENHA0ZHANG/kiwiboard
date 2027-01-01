import type { YahooBar } from "./yahoo";
import { ema, r2 } from "./indicators";

// ── Trend-and-liquidity screens (Market Scan v3) ─────────────────────────────
// Two daily screens the market scan runs before it looks for entries:
//   Leaders   large, very liquid stocks in a clear uptrend
//   Momentum  smaller stocks with more short-term push
// A stock that passes is in play; the buy point still comes from a setup or
// a base. In the 2018–2026 study of ~1,900 US stocks
// (research/backtest/bt_focus_v3.py, docs/algorithm-v2-plan.md) Special
// Focus names that also passed a screen averaged +0.20R with the plan exit,
// the rest +0.06R; the gap was widest among S&P 500 and Nasdaq 100 names.
// A screen on its own is not a buy point: a weak base in a strong stock did
// worse, so the screens rank Special Focus names but never add one.

/** Quote data the bars don't carry, from the scan's Yahoo screener pass. */
export interface ScreenMeta {
  market_cap?: number | null;   // US$
  shares?: number | null;       // shares outstanding of the listed class
}

export interface ScreenResult {
  leader: boolean;
  momentum: boolean;
  rsi12: number | null;
  chg_3m_pct: number | null;    // 63 sessions
  dollar_vol20: number | null;  // 20-session average, US$
  vol20: number | null;         // 20-session average, shares
  turnover_pct: number | null;  // vol20 / shares outstanding
  market_cap: number | null;
  range_pct: number | null;     // average daily range of the last RANGE_DAYS sessions
  trend: boolean;               // the momentum screen's price part: RSI12 ≥ 60, close above the 50-day SMA and 21 EMA
}

export const LEADER_RULES = { cap: 10e9, dollarVol: 500e6, vol: 3e6, chg3m: 20, rsi: 55 } as const;
export const MOMENTUM_RULES = { cap: 500e6, price: 2, dollarVol: 50e6, vol: 1e6, turnover: 0.5, rsi: 60 } as const;
/**
 * The scan leaves out stocks that move less than this a day, in %. One that is
 * being bought jumps to the offer and sits there with a strong RSI and a big
 * 3-month change. Ten sessions show it sooner than the usual ADR of 20, which
 * still has the jump in it.
 */
export const MIN_RANGE = 1;
const RANGE_DAYS = 10;

/** Wilder's RSI on closes[0..t] (same smoothing as analysis.ts `rsi`). */
function rsiAt(closes: number[], t: number, period: number): number | null {
  if (t < period) return null;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= period; i++) {
    const d = closes[i] - closes[i - 1];
    if (d >= 0) gain += d; else loss -= d;
  }
  let g = gain / period;
  let l = loss / period;
  for (let i = period + 1; i <= t; i++) {
    const d = closes[i] - closes[i - 1];
    g = (g * (period - 1) + (d > 0 ? d : 0)) / period;
    l = (l * (period - 1) + (d < 0 ? -d : 0)) / period;
  }
  return l === 0 ? 100 : 100 - 100 / (1 + g / l);
}

/**
 * Both screens on bar t (the last finished session). Volume averages use the
 * 20 sessions up to t. Without a market cap (a symbol the scan hasn't seen,
 * e.g. an ETF) neither screen can pass.
 */
export function screenAt(bars: YahooBar[], t: number, meta?: ScreenMeta | null): ScreenResult {
  const out: ScreenResult = {
    leader: false, momentum: false, rsi12: null, chg_3m_pct: null, dollar_vol20: null, vol20: null,
    turnover_pct: null, market_cap: null, range_pct: null, trend: false,
  };
  if (t < 1 || t >= bars.length) return out;
  const closes = bars.slice(0, t + 1).map((b) => b.close);
  const c = closes[t];
  const from = Math.max(0, t - 19);
  let vol = 0;
  let dv = 0;
  for (let i = from; i <= t; i++) { vol += bars[i].volume || 0; dv += (bars[i].volume || 0) * bars[i].close; }
  const ranges = bars.slice(Math.max(0, t - RANGE_DAYS + 1), t + 1).filter((b) => b.low > 0).map((b) => b.high / b.low - 1);
  const range = ranges.length ? (ranges.reduce((s, v) => s + v, 0) / ranges.length) * 100 : null;
  const k = t - from + 1;
  const vol20 = vol / k;
  const dollarVol20 = dv / k;
  const rsi12 = rsiAt(closes, t, 12);
  const e21 = ema(closes, 21)[t];
  const sma50 = t >= 49 ? closes.slice(t - 49).reduce((s, v) => s + v, 0) / 50 : null;
  const chg3m = t >= 63 && closes[t - 63] > 0 ? (c / closes[t - 63] - 1) * 100 : null;
  const cap = meta?.market_cap ?? null;
  const shares = meta?.shares ?? (cap && c > 0 ? cap / c : null);
  const turnover = shares && shares > 0 ? (vol20 / shares) * 100 : null;
  const full = k >= 20;

  out.rsi12 = rsi12 == null ? null : r2(rsi12);
  out.chg_3m_pct = chg3m == null ? null : r2(chg3m);
  out.dollar_vol20 = full ? Math.round(dollarVol20) : null;
  out.vol20 = full ? Math.round(vol20) : null;
  out.turnover_pct = turnover == null ? null : r2(turnover);
  out.market_cap = cap;
  out.range_pct = range == null ? null : r2(range);
  out.trend = rsi12 != null && rsi12 >= MOMENTUM_RULES.rsi && sma50 != null && c > sma50 && c > e21;

  const moves = range != null && range >= MIN_RANGE;
  const L = LEADER_RULES;
  out.leader = full && moves && cap != null && cap >= L.cap && dollarVol20 >= L.dollarVol && vol20 >= L.vol &&
    chg3m != null && chg3m >= L.chg3m && rsi12 != null && rsi12 >= L.rsi && c > e21;
  const M = MOMENTUM_RULES;
  out.momentum = full && moves && cap != null && cap >= M.cap && c >= M.price && dollarVol20 >= M.dollarVol &&
    vol20 >= M.vol && turnover != null && turnover >= M.turnover && out.trend;
  return out;
}
