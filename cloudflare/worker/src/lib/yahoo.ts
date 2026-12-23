export interface YahooChartPoint {
  date: string;
  close: number;
}

interface YahooChartMeta {
  regularMarketPrice?: number | null;
  regularMarketTime?: number | null;
  regularMarketDayHigh?: number | null;
  regularMarketDayLow?: number | null;
  regularMarketVolume?: number | null;
  regularMarketChangePercent?: number | null;
  /** The exchange's offset from UTC, in seconds. */
  gmtoffset?: number | null;
}

interface YahooQuoteArrays {
  open?: (number | null)[];
  high?: (number | null)[];
  low?: (number | null)[];
  close?: (number | null)[];
  volume?: (number | null)[];
}

interface YahooChartResult {
  meta?: YahooChartMeta;
  timestamp?: number[];
  indicators?: { quote?: YahooQuoteArrays[] };
}

const INTERVAL_UNIT_SECONDS: Record<string, number> = {
  m: 60,
  h: 3600,
  d: 86400,
  wk: 7 * 86400,
  mo: 31 * 86400,
};

function intervalSeconds(interval: string): number {
  const m = /^(\d+)(m|h|d|wk|mo)$/i.exec(interval.trim());
  if (!m) return 86400;
  return parseInt(m[1], 10) * (INTERVAL_UNIT_SECONDS[m[2].toLowerCase()] ?? 86400);
}

/**
 * Yahoo regularly serves the newest bar with a null `close` even after the
 * session has settled — open/high/low/volume are all present and the settled
 * price is only exposed via `meta.regularMarketPrice`. Since we drop bars
 * without a close, such a response silently pins every exchange-traded symbol
 * one session behind while 24/7 symbols (crypto) keep looking fine. Patch the
 * price back in, but only while the quote timestamp still falls inside that
 * bar's interval so we never attribute a newer print to an older bar.
 */
function patchLastBarFromMeta(result: YahooChartResult, interval: string): void {
  const ts = result.timestamp;
  const q = result.indicators?.quote?.[0];
  const meta = result.meta;
  if (!ts?.length || !q?.close || !meta) return;

  const i = ts.length - 1;
  if (q.close[i] != null) return;

  const price = meta.regularMarketPrice;
  const quoteTime = meta.regularMarketTime;
  if (typeof price !== "number" || !Number.isFinite(price)) return;
  if (typeof quoteTime !== "number") return;
  if (quoteTime < ts[i] || quoteTime >= ts[i] + intervalSeconds(interval)) return;

  q.close[i] = price;
  if (q.open && q.open[i] == null) q.open[i] = price;
  if (q.high && q.high[i] == null) q.high[i] = meta.regularMarketDayHigh ?? price;
  if (q.low && q.low[i] == null) q.low[i] = meta.regularMarketDayLow ?? price;
  if (q.volume && q.volume[i] == null) q.volume[i] = meta.regularMarketVolume ?? 0;
}

export interface YahooNewsArticle {
  title: string;
  url: string;
  source: string;
  summary: string;
  datetime: string;
  ts: number;
}

/**
 * Fetch news headlines from Yahoo Finance's public search endpoint. No API key
 * required, so this works as a reliable fallback when Finnhub returns nothing.
 */
export async function fetchYahooNews(query: string, count = 12): Promise<YahooNewsArticle[]> {
  const url = new URL("https://query1.finance.yahoo.com/v1/finance/search");
  url.searchParams.set("q", query);
  url.searchParams.set("newsCount", String(count));
  url.searchParams.set("quotesCount", "0");
  url.searchParams.set("enableFuzzyQuery", "false");

  try {
    const resp = await fetch(url.toString(), {
      headers: { "User-Agent": "Mozilla/5.0", Accept: "application/json" },
      cf: { cacheTtl: 600, cacheEverything: false },
      signal: AbortSignal.timeout(8000),
    });
    if (!resp.ok) return [];
    const data = await resp.json() as {
      news?: Array<{
        title?: string; link?: string; publisher?: string;
        providerPublishTime?: number; uuid?: string;
      }>;
    };
    const news = data?.news ?? [];
    const out: YahooNewsArticle[] = [];
    const seen = new Set<string>();
    for (const n of news) {
      const title = (n.title ?? "").trim();
      const link = (n.link ?? "").trim();
      if (!title || !link || seen.has(title)) continue;
      seen.add(title);
      const ts = Number(n.providerPublishTime ?? 0) || 0;
      let iso = "";
      if (ts > 0) { try { iso = new Date(ts * 1000).toISOString(); } catch { /* noop */ } }
      out.push({
        title, url: link, source: (n.publisher ?? "").trim(),
        summary: "", datetime: iso, ts,
      });
      if (out.length >= count) break;
    }
    return out;
  } catch {
    return [];
  }
}

/**
 * Closes from Yahoo's chart endpoint. Dates are UTC; `localDates` uses the
 * exchange's own calendar instead (Sydney opens at 23:00 UTC the day before).
 */
export async function fetchYahooChart(
  symbol: string,
  range = "1y",
  interval = "1d",
  localDates = false,
): Promise<YahooChartPoint[]> {
  const url = new URL(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}`);
  url.searchParams.set("range", range);
  url.searchParams.set("interval", interval);
  url.searchParams.set("includePrePost", "false");

  const resp = await fetch(url.toString(), {
    headers: {
      "User-Agent": "Mozilla/5.0",
      Accept: "application/json",
    },
    cf: { cacheTtl: 300, cacheEverything: false },
  });

  if (!resp.ok) return [];

  try {
    const data = await resp.json() as { chart?: { result?: YahooChartResult[] } };
    const result = data?.chart?.result?.[0];
    if (!result) return [];
    patchLastBarFromMeta(result, interval);
    const timestamps = result.timestamp ?? [];
    const closes = result.indicators?.quote?.[0]?.close ?? [];
    // Yahoo gives one offset for the whole series; the extra hour keeps bars
    // stamped at midnight on the other side of a clock change on their day.
    const offset = localDates ? (result.meta?.gmtoffset ?? 0) + 3600 : 0;

    const out: YahooChartPoint[] = [];
    for (let i = 0; i < timestamps.length; i++) {
      const c = closes[i];
      if (c == null) continue;
      const d = new Date((timestamps[i] + offset) * 1000).toISOString().slice(0, 10);
      out.push({ date: d, close: c });
    }
    return out;
  } catch {
    return [];
  }
}

// Yahoo's spark endpoint answers at most 20 symbols per call.
const SPARK_BATCH = 20;

/** Raw spark results by symbol: one request per 20 symbols. */
async function sparkResults(
  symbols: readonly string[],
  range: string,
  interval: string,
): Promise<Map<string, YahooChartResult>> {
  const batches: string[][] = [];
  for (let i = 0; i < symbols.length; i += SPARK_BATCH) batches.push(symbols.slice(i, i + SPARK_BATCH));
  const settled = await Promise.allSettled(batches.map(async (batch) => {
    const url = new URL("https://query1.finance.yahoo.com/v7/finance/spark");
    url.searchParams.set("symbols", batch.join(","));
    url.searchParams.set("range", range);
    url.searchParams.set("interval", interval);
    const resp = await fetch(url.toString(), {
      headers: { "User-Agent": "Mozilla/5.0", Accept: "application/json" },
      cf: { cacheTtl: 300, cacheEverything: false },
      signal: AbortSignal.timeout(15000),
    });
    if (!resp.ok) throw new Error(`spark HTTP ${resp.status}`);
    return await resp.json() as {
      spark?: { result?: Array<{ symbol?: string; response?: YahooChartResult[] }> };
    };
  }));
  const out = new Map<string, YahooChartResult>();
  for (const r of settled) {
    if (r.status !== "fulfilled") { console.error("Yahoo spark:", r.reason); continue; }
    for (const item of r.value?.spark?.result ?? []) {
      const result = item.response?.[0];
      if (item.symbol && result) out.set(item.symbol, result);
    }
  }
  return out;
}

/**
 * Closes for many symbols at once from Yahoo's spark endpoint: one request
 * per 20 symbols instead of one each, which matters under the free plan's
 * 50 outbound requests per invocation. Same series as fetchYahooChart
 * (checked on all 22 default market rows on 2026-11-28; spark rounds to two
 * decimals), with the same patch for a newest bar that has no close yet.
 * Symbols Yahoo doesn't return are simply missing from the map.
 */
export async function fetchYahooSpark(
  symbols: readonly string[],
  range = "1y",
  interval = "1d",
): Promise<Map<string, YahooChartPoint[]>> {
  const out = new Map<string, YahooChartPoint[]>();
  for (const [symbol, result] of await sparkResults(symbols, range, interval)) {
    patchLastBarFromMeta(result, interval);
    const ts = result.timestamp ?? [];
    const closes = result.indicators?.quote?.[0]?.close ?? [];
    const points: YahooChartPoint[] = [];
    for (let i = 0; i < ts.length; i++) {
      const c = closes[i];
      if (c == null) continue;
      points.push({ date: new Date(ts[i] * 1000).toISOString().slice(0, 10), close: c });
    }
    if (points.length) out.set(symbol, points);
  }
  return out;
}

export interface IndexSessions {
  /** The last five sessions, newest last, dated by the exchange's calendar. */
  points: YahooChartPoint[];
  /** When the newest close was quoted (epoch seconds). */
  at: number;
}

/**
 * The last five sessions of stock indexes, one request per 20 symbols.
 *
 * Yahoo's daily series can't be trusted for the newest days: for hours it may
 * leave out the latest session or the one before it. On 2026-12-23 that put
 * the S&P 500 a day behind and turned the 1-day change of every index in Asia
 * and Europe into a 2-day one. The 30-minute bars stayed complete, but their
 * last one misses the closing auction, so the session Yahoo's quote belongs
 * to takes its official price, and the session before it the close implied by
 * the quote's daily change.
 */
export async function fetchIndexSessions(symbols: readonly string[]): Promise<Map<string, IndexSessions>> {
  const out = new Map<string, IndexSessions>();
  for (const [symbol, result] of await sparkResults(symbols, "5d", "30m")) {
    const ts = result.timestamp ?? [];
    const closes = result.indicators?.quote?.[0]?.close ?? [];
    const meta = result.meta ?? {};
    const localDay = (t: number) => Math.floor((t + (meta.gmtoffset ?? 0)) / 86400);
    const days: Array<{ day: number; close: number; at: number }> = [];
    for (let i = 0; i < ts.length; i++) {
      const close = closes[i];
      if (close == null) continue;
      const day = localDay(ts[i]);
      const last = days[days.length - 1];
      if (last && last.day === day) { last.close = close; last.at = ts[i]; }
      else days.push({ day, close, at: ts[i] });
    }
    if (!days.length) continue;

    const { regularMarketPrice: price, regularMarketTime: at, regularMarketChangePercent: chg } = meta;
    if (typeof price === "number" && price > 0 && typeof at === "number") {
      const i = days.findIndex((d) => d.day === localDay(at));
      if (i >= 0) {
        if (at >= days[i].at) { days[i].close = price; days[i].at = at; }
        if (i > 0 && typeof chg === "number" && chg > -100) days[i - 1].close = price / (1 + chg / 100);
      }
    }
    out.set(symbol, {
      points: days.map((d) => ({ date: new Date(d.day * 86400_000).toISOString().slice(0, 10), close: d.close })),
      at: days[days.length - 1].at,
    });
  }
  return out;
}

/**
 * Fills an index's closes with the sessions Yahoo's daily series lacks (see
 * fetchIndexSessions). For "max" Yahoo sends a point per month or quarter,
 * then the latest quote as one more; there the newest session stands for the
 * period under way.
 */
export function withRecentSessions(
  daily: YahooChartPoint[],
  recent: YahooChartPoint[] = [],
): YahooChartPoint[] {
  if (!daily.length || !recent.length) return daily.length ? daily : recent;
  // Only the newest few days can be missing: keep the long part as it is.
  daily = daily.slice();
  const tail = daily.splice(-10);
  if (Date.parse(tail[tail.length - 1].date) - Date.parse(tail[0].date) > 60 * 86400_000) {
    const latest = recent[recent.length - 1];
    const month = (p: YahooChartPoint) => Number(p.date.slice(0, 4)) * 12 + Number(p.date.slice(5, 7));
    tail.pop();
    const [before, last] = tail.slice(-2);
    if (last && month(latest) - month(last) < month(last) - month(before)) tail.pop();   // same period
    return [...daily, ...tail, latest];
  }
  const have = new Set(tail.map((p) => p.date));
  tail.push(...recent.filter((p) => !have.has(p.date) && p.date > tail[0].date));
  tail.sort((a, b) => a.date.localeCompare(b.date));
  return [...daily, ...tail];
}

/** Closes of one stock index over `range`, dated by the exchange's calendar, no session missing. */
export async function fetchIndexDaily(symbol: string, range = "1y"): Promise<YahooChartPoint[]> {
  const [daily, sessions] = await Promise.all([
    fetchYahooChart(symbol, range, "1d", true),
    fetchIndexSessions([symbol]),
  ]);
  return withRecentSessions(daily, sessions.get(symbol)?.points);
}

export interface YahooQuote {
  date: string;
  close: number;
  open?: number;
  high?: number;
  low?: number;
}

/** Fetch a single current quote (latest close, 1d change) from Yahoo Finance. */
export async function fetchYahooQuote(symbol: string): Promise<YahooQuote | null> {
  const points = await fetchYahooChart(symbol, "5d", "1d");
  if (!points.length) return null;
  return points[points.length - 1];
}

export interface YahooBar {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

/**
 * Fetch full OHLCV daily bars from Yahoo Finance. Unlike fetchYahooChart
 * (which only keeps `close`), this preserves open/high/low/volume so the
 * Watchlist page can compute range/volatility/volume metrics and draw
 * candlesticks.
 */
export async function fetchYahooOHLCV(
  symbol: string,
  range = "1y",
  interval = "1d",
): Promise<YahooBar[]> {
  const url = new URL(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}`);
  url.searchParams.set("range", range);
  url.searchParams.set("interval", interval);
  url.searchParams.set("includePrePost", "false");

  const resp = await fetch(url.toString(), {
    headers: { "User-Agent": "Mozilla/5.0", Accept: "application/json" },
    cf: { cacheTtl: 300, cacheEverything: false },
  });
  if (!resp.ok) return [];

  try {
    const data = await resp.json() as { chart?: { result?: YahooChartResult[] } };
    const result = data?.chart?.result?.[0];
    if (!result) return [];
    patchLastBarFromMeta(result, interval);
    const ts = result.timestamp ?? [];
    const q = result.indicators?.quote?.[0] ?? {};
    const opens = q.open ?? [];
    const highs = q.high ?? [];
    const lows = q.low ?? [];
    const closes = q.close ?? [];
    const vols = q.volume ?? [];

    // Intraday intervals (e.g. 30m, 60m, 1h, 90m) need the time-of-day kept
    // on the label; daily / weekly / monthly only need the calendar date.
    const isIntraday = /\d+\s*m$|h$/i.test(interval) && interval !== "1mo" && interval !== "3mo";

    const out: YahooBar[] = [];
    const at: number[] = [];   // start time of each bar kept
    for (let i = 0; i < ts.length; i++) {
      const c = closes[i];
      const h = highs[i];
      const l = lows[i];
      const o = opens[i];
      if (c == null || h == null || l == null || o == null) continue;
      const iso = new Date(ts[i] * 1000).toISOString();
      at.push(ts[i]);
      out.push({
        date: isIntraday ? iso.slice(0, 16).replace("T", " ") : iso.slice(0, 10),
        open: o, high: h, low: l, close: c,
        volume: vols[i] ?? 0,
      });
    }

    // Weekly and intraday series end with the quote as a bar of its own,
    // stamped with the quote's time: the current week came as two candles
    // (its settled days, then today), a 30-minute chart ended in a flat bar at
    // 16:00. Fold it into the bar it belongs to.
    const n = out.length;
    if (interval !== "1d" && n > 1) {
      const last = out[n - 1], prev = out[n - 2];
      const gap = (at[n - 1] - at[n - 2]) / intervalSeconds(interval);
      const closingPrint = isIntraday && last.volume === 0 && last.high === last.low;
      if (gap < 0.9 || (closingPrint && gap < 1.1)) {
        prev.high = Math.max(prev.high, last.high);
        prev.low = Math.min(prev.low, last.low);
        prev.close = last.close;
        prev.volume += last.volume;
        out.pop();
      }
    }
    return out;
  } catch {
    return [];
  }
}
