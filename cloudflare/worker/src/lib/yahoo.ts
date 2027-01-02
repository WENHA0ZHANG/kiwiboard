import { aboutStock } from "./stories";
import { roomForSecondTry } from "./subrequests";

// ── Asking Yahoo ─────────────────────────────────────────────────────────────
// Now and then Yahoo turns the Worker away, or sends an answer with nothing in
// it. Good answers are shared through the edge cache for some minutes; refusals
// aren't, or a chart would stay empty for as long. What was refused is asked
// once more on Yahoo's other host, if the call has requests to spare. (The
// market scan asks without a second try: it has its own.)
const HOSTS = ["query1.finance.yahoo.com", "query2.finance.yahoo.com"];

/**
 * Yahoo's answer as JSON, or null when it gave none. `full` tells whether
 * there is something in it; a 404 (no such symbol) is an answer as it is.
 * It is kept for `keep` seconds; `timeout` is in milliseconds. An answer that
 * is only `enough` counts when neither host has a full one.
 */
async function askYahoo<T>(
  path: string,
  params: Record<string, string>,
  full: (data: T) => unknown,
  { keep = 300, timeout, enough }: { keep?: number; timeout?: number; enough?: (data: T) => unknown } = {},
): Promise<T | null> {
  let spare: T | null = null;
  for (const host of HOSTS) {
    let why: string;
    try {
      const resp = await fetch(`https://${host}${path}?${new URLSearchParams(params)}`, {
        headers: { "User-Agent": "Mozilla/5.0", Accept: "application/json" },
        cf: { cacheEverything: true, cacheTtlByStatus: { "200-299": keep, "300-599": -1 } },
        ...(timeout ? { signal: AbortSignal.timeout(timeout) } : {}),
      });
      if (resp.ok || resp.status === 404) {
        const data = await resp.json() as T;
        if (!resp.ok || full(data)) return data;
        if (enough?.(data)) spare = data;
        why = "nothing in it";
      } else {
        why = `HTTP ${resp.status}`;
        await resp.body?.cancel();   // frees the connection
      }
    } catch (e) {
      why = String(e);
    }
    console.error(`Yahoo: ${why} from ${host}${path}`);
    if (why.startsWith("TimeoutError") || !roomForSecondTry()) break;
  }
  return spare;
}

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
  exchangeTimezoneName?: string | null;
  currentTradingPeriod?: { regular?: { start?: number | null } } | null;
  longName?: string | null;
  shortName?: string | null;
  instrumentType?: string | null;
  currency?: string | null;
  /** Decimals Yahoo shows the price with. */
  priceHint?: number | null;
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
  /** Further symbols on the same timestamps: prices, no volume. */
  comparisons?: Array<YahooQuoteArrays & { symbol?: string }>;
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

interface YahooSearchStory {
  title?: string; link?: string; publisher?: string;
  providerPublishTime?: number; uuid?: string;
  /** The stocks a story is tagged with, the one it is about first. */
  relatedTickers?: string[];
}

/** Stories for a search, and what Yahoo calls the stock searched for. */
async function searchYahooNews(query: string, count: number): Promise<{ stories: YahooSearchStory[]; name: string }> {
  const data = await askYahoo<{ news?: YahooSearchStory[]; quotes?: Array<{ symbol?: string; longname?: string; shortname?: string }> }>(
    "/v1/finance/search",
    { q: query, newsCount: String(count), quotesCount: "1", enableFuzzyQuery: "false" },
    (d) => d?.news?.length,
    { keep: 600, timeout: 8000, enough: (d) => d?.news },   // for some stocks it never has any
  );
  if (!data) throw new Error("Yahoo didn't answer");
  const quote = data.quotes?.find((q) => q.symbol === query);
  return { stories: data.news ?? [], name: quote?.longname || quote?.shortname || "" };
}

export interface StockStory { title: string; url: string; source: string; ts: number }

// Yahoo tags Alphabet's stories with any of three tickers.
const ALPHABET = ["GOOG", "GOOGL", "GOOGN"];

/**
 * The newest story about a stock, or null when Yahoo has none. Half of what a
 * ticker brings up only mentions it, so a story that names it in the title
 * wins, then one tagged with it first. Throws when Yahoo doesn't answer.
 */
export async function fetchStockStory(symbol: string): Promise<StockStory | null> {
  const tags = ALPHABET.includes(symbol) ? ALPHABET : [symbol];
  const { stories, name } = await searchYahooNews(symbol, 8);
  const about = aboutStock(symbol, name);
  const [best] = stories
    .filter((n) => n.title && n.link && n.providerPublishTime && n.relatedTickers?.some((t) => tags.includes(t)))
    .map((n) => ({ title: n.title!.trim(), url: n.link!.trim(), source: (n.publisher ?? "").trim(), ts: n.providerPublishTime!, tag: tags.includes(n.relatedTickers![0]) ? 1 : 0 }))
    .sort((a, b) => about(b) - about(a) || b.tag - a.tag || b.ts - a.ts);
  return best ? { title: best.title, url: best.url, source: best.source, ts: best.ts } : null;
}

/**
 * Fetch news headlines from Yahoo Finance's public search endpoint. No API key
 * required, so this works as a reliable fallback when Finnhub returns nothing.
 */
export async function fetchYahooNews(query: string, count = 12): Promise<YahooNewsArticle[]> {
  try {
    const { stories: news } = await searchYahooNews(query, count);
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
  return chartPoints((await askChart(symbol, { range, interval }))?.result, interval, localDates);
}

/** A stock's daily closes, and its company's name. */
export async function fetchNamedChart(symbol: string, range: string): Promise<{ name: string; points: YahooChartPoint[] }> {
  const result = (await askChart(symbol, { range, interval: "1d" }))?.result;
  return { name: result?.meta?.longName || result?.meta?.shortName || "", points: chartPoints(result, "1d", false) };
}

function chartPoints(result: YahooChartResult | undefined, interval: string, localDates: boolean): YahooChartPoint[] {
  if (!result) return [];
  try {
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
  const answers = await Promise.all(batches.map((batch) =>
    askYahoo<{ spark?: { result?: Array<{ symbol?: string; response?: YahooChartResult[] }> } }>(
      "/v7/finance/spark", { symbols: batch.join(","), range, interval }, (d) => d?.spark?.result?.length, { timeout: 15000 },
    )));
  const out = new Map<string, YahooChartResult>();
  for (const answer of answers) {
    for (const item of answer?.spark?.result ?? []) {
      const result = item.response?.[0];
      if (item.symbol && result) out.set(item.symbol, result);
    }
  }
  return out;
}

/**
 * Puts back the close before the newest one when Yahoo left that session out
 * (see "Sessions Yahoo leaves out" below): the quote's daily change is
 * measured from it. Except before the next open, when it may already count
 * from the newest close itself: a change of exactly 0, which tells nothing.
 */
function withPreviousClose(points: YahooChartPoint[], meta: YahooChartMeta = {}): YahooChartPoint[] {
  const { regularMarketPrice: price, regularMarketChangePercent: chg } = meta;
  const [prev, last] = points.slice(-2);
  if (!last || typeof price !== "number" || typeof chg !== "number" || chg <= -100 || chg === 0) return points;
  const close = price / (1 + chg / 100);
  if (Math.abs(prev.close - close) < 0.011 + close * 1e-5) return points;   // spark rounds to cents
  for (let t = Date.parse(last.date) - 86400_000; t > Date.parse(prev.date); t -= 86400_000) {
    const d = new Date(t);
    if (d.getUTCDay() % 6 === 0) continue;   // a weekend is no gap
    return [...points.slice(0, -1), { date: d.toISOString().slice(0, 10), close }, last];
  }
  return points;
}

/**
 * Closes for many symbols at once from Yahoo's spark endpoint: one request
 * per 20 symbols instead of one each, which matters under the free plan's
 * 50 outbound requests per invocation. Same series as fetchYahooChart
 * (checked on all 22 default market rows on 2026-11-28; spark rounds to two
 * decimals), with the same patch for a newest bar that has no close yet.
 * Symbols Yahoo doesn't return are simply missing from the map. `whole` puts
 * back a stock's previous close when Yahoo lacks it, for changes counted in
 * sessions.
 */
export async function fetchYahooSpark(
  symbols: readonly string[],
  range = "1y",
  interval = "1d",
  whole = false,
): Promise<Map<string, YahooChartPoint[]>> {
  const out = new Map<string, YahooChartPoint[]>();
  for (const [symbol, result] of await sparkResults(symbols, range, interval)) {
    patchLastBarFromMeta(result, interval);
    const ts = result.timestamp ?? [];
    const closes = result.indicators?.quote?.[0]?.close ?? [];
    // Sydney opens on the day before in UTC. What trades all day is stamped at
    // midnight, which today's offset would move across a clock change.
    const offset = ALL_DAY_RE.test(symbol) ? 0 : result.meta?.gmtoffset ?? 0;
    const points: YahooChartPoint[] = [];
    for (let i = 0; i < ts.length; i++) {
      const c = closes[i];
      if (c == null) continue;
      points.push({ date: new Date((ts[i] + offset) * 1000).toISOString().slice(0, 10), close: c });
    }
    if (points.length) out.set(symbol, whole && !ALL_DAY_RE.test(symbol) ? withPreviousClose(points, result.meta) : points);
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
 * the quote's daily change (not when that is 0, see withPreviousClose).
 *
 * In the first minutes after an open the quote may already hold the new price
 * under the last session's time, which made Hong Kong's opening value of
 * 2026-12-24 the close of the 23rd: then it is left out.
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
    const open = meta.currentTradingPeriod?.regular?.start ?? 0;
    const behind = typeof at === "number" && at < open && open * 1000 <= Date.now();
    if (typeof price === "number" && price > 0 && typeof at === "number" && !behind) {
      const i = days.findIndex((d) => d.day === localDay(at));
      if (i >= 0) {
        if (at >= days[i].at) { days[i].close = price; days[i].at = at; }
        if (i > 0 && typeof chg === "number" && chg > -100 && chg !== 0) days[i - 1].close = price / (1 + chg / 100);
      }
    }
    out.set(symbol, {
      points: days.map((d) => ({ date: new Date(d.day * 86400_000).toISOString().slice(0, 10), close: d.close })),
      at: days[days.length - 1].at,
    });
  }
  return out;
}

export interface DayQuote {
  /** The session it belongs to, by the exchange's calendar (YYYY-MM-DD). */
  date: string;
  tz: string;
  name: string;
  /** Yahoo's word for it: EQUITY, ETF, INDEX … */
  type: string;
  price: number;
  /** The daily change in percent. */
  chg: number | null;
  /** The price five minutes after the open, the day's high and the close before. */
  open: number;
  high: number;
  prev: number | null;
}

/** Today's numbers (or the last session's) of many stocks, one request per 20. Those Yahoo doesn't know are left out. */
export async function fetchDayQuotes(symbols: readonly string[]): Promise<Map<string, DayQuote>> {
  const out = new Map<string, DayQuote>();
  for (const [symbol, result] of await sparkResults(symbols, "1d", "5m")) {
    const meta = result.meta ?? {};
    const closes = (result.indicators?.quote?.[0]?.close ?? []).filter((c): c is number => c != null);
    const { regularMarketPrice: price, regularMarketTime: at, regularMarketChangePercent: chg } = meta;
    if (typeof price !== "number" || typeof at !== "number") continue;
    out.set(symbol, {
      date: new Date((at + (meta.gmtoffset ?? 0)) * 1000).toISOString().slice(0, 10),
      tz: meta.exchangeTimezoneName ?? "",
      name: meta.longName || meta.shortName || symbol,
      type: meta.instrumentType ?? "",
      price, chg: chg ?? null,
      open: closes[0] ?? price,
      high: meta.regularMarketDayHigh ?? Math.max(price, ...closes),
      prev: typeof chg === "number" && chg > -100 ? price / (1 + chg / 100) : null,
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
  if (!daily.length || !recent.length) return daily;   // five days are no year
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
  /** Yahoo's daily series lacked the session: made from intraday bars, which miss part of the volume. */
  volumeEstimated?: boolean;
}

/** A price bar with the time it starts (epoch seconds). */
type TimedBar = Omit<YahooBar, "date"> & { t: number };

/** Null when Yahoo didn't answer; without a `result` when it doesn't know the symbol. */
async function askChart(symbol: string, params: Record<string, string>): Promise<{ result?: YahooChartResult } | null> {
  const data = await askYahoo<{ chart?: { result?: YahooChartResult[] } }>(
    `/v8/finance/chart/${encodeURIComponent(symbol)}`, { ...params, includePrePost: "false" },
    // Now and then an answer comes without prices, and stays for its 5 minutes.
    (d) => d?.chart?.result?.[0]?.timestamp?.length, { enough: (d) => d?.chart?.result?.[0] },
  );
  return data && { result: data.chart?.result?.[0] };
}

const isIntraday = (interval: string) => /\d+\s*m$|h$/i.test(interval);   // 30m, 60m, 1h; not 1mo

/** Days since 1970, and the month, at the exchange. Yahoo gives one UTC offset
 *  for a whole series, so a midnight from before a clock change can read as
 *  23:00: add an hour (3600) to the start of a week or month. */
const dayAt = (t: number, meta?: YahooChartMeta) => Math.floor((t + (meta?.gmtoffset ?? 0)) / 86400);
const monthAt = (t: number, meta?: YahooChartMeta) => new Date(dayAt(t, meta) * 86400_000).toISOString().slice(0, 7);

/** Whole bars, oldest first; bars Yahoo left a price out of are dropped. */
function timedBars(result: YahooChartResult, interval: string): TimedBar[] {
  patchLastBarFromMeta(result, interval);
  const ts = result.timestamp ?? [];
  const q = result.indicators?.quote?.[0] ?? {};
  const out: TimedBar[] = [];
  for (let i = 0; i < ts.length; i++) {
    const open = q.open?.[i], high = q.high?.[i], low = q.low?.[i], close = q.close?.[i];
    if (close == null || high == null || low == null || open == null) continue;
    out.push({ t: ts[i], open, high, low, close, volume: q.volume?.[i] ?? 0 });
  }

  // Monthly, weekly and intraday series end with the quote as a bar of its
  // own, stamped with the quote's time: the current week came as two candles
  // (its settled days, then today), a 30-minute chart ended in a flat bar at
  // 16:00. Fold it into the bar it belongs to. (A week is an hour short when
  // the clocks change, hence 0.99.)
  const n = out.length;
  if (interval !== "1d" && n > 1) {
    const last = out[n - 1], prev = out[n - 2];
    const gap = (last.t - prev.t) / intervalSeconds(interval);
    const closingPrint = isIntraday(interval) && last.volume === 0 && last.high === last.low;
    if (interval === "1mo" ? monthAt(last.t, result.meta) === monthAt(prev.t + 3600, result.meta) : gap < 0.99 || (closingPrint && gap < 1.1)) {
      prev.high = Math.max(prev.high, last.high);
      prev.low = Math.min(prev.low, last.low);
      prev.close = last.close;
      prev.volume += last.volume;
      out.pop();
    }
  }
  return out;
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
  const result = (await askChart(symbol, { range, interval }))?.result;
  if (!result) return [];
  try {
    // Intraday bars need the time of day on the label; daily / weekly /
    // monthly ones only the calendar date.
    const intraday = isIntraday(interval);
    return timedBars(result, interval).map(({ t, ...bar }) => {
      const iso = new Date(t * 1000).toISOString();
      return { date: intraday ? iso.slice(0, 16).replace("T", " ") : iso.slice(0, 10), ...bar };
    });
  } catch {
    return [];
  }
}

// ── Sessions Yahoo leaves out ────────────────────────────────────────────────
// For hours at a time Yahoo's daily series has an empty row where a recent
// session belongs. On 2026-12-23, from the opening bell on, every US stock
// lacked the day before: RKLB's 1-day change read -8.6% instead of +0.4%, and
// buy points logged that evening couldn't be found. The 30-minute bars stay
// complete, so the session is rebuilt from them.

/** Traded around the clock: no sessions to miss. */
const ALL_DAY_RE = /(-USD|=F|=X)$/;
const SESSION_BATCH = 6;   // Yahoo answers for one symbol and five `comparisons`

/** Bars added up into longer ones: a day, a week or a month each. */
function combine<K>(bars: TimedBar[], key: (t: number) => K): Map<K, TimedBar> {
  const out = new Map<K, TimedBar>();
  for (const b of bars) {
    const sum = out.get(key(b.t));
    if (!sum) { out.set(key(b.t), { ...b }); continue; }
    sum.high = Math.max(sum.high, b.high);
    sum.low = Math.min(sum.low, b.low);
    sum.close = b.close;
    sum.volume += b.volume;
  }
  return out;
}

/**
 * Daily bars, and the days near the end that Yahoo has no prices for: rows
 * without an open, or the quote's own day when the series stops before it.
 */
function dailySeries(symbol: string, result: YahooChartResult): { bars: TimedBar[]; missing: number[] } {
  const { meta, timestamp = [] } = result;
  const open = result.indicators?.quote?.[0]?.open ?? [];
  // Looked up first: timedBars patches the newest row, with the price for an open.
  const have = new Set(timestamp.filter((_, i) => open[i] != null).slice(-6).map((t) => dayAt(t, meta)));
  const bars = timedBars(result, "1d");
  if (!bars.length || ALL_DAY_RE.test(symbol)) return { bars, missing: [] };
  const quoted = dayAt(meta?.regularMarketTime ?? bars[bars.length - 1].t, meta);
  const days = new Set([...timestamp.slice(-5).map((t) => dayAt(t, meta)), quoted]);
  return { bars, missing: [...days].filter((day) => !have.has(day) && day <= quoted) };
}

/** The last five sessions, by day, of up to six symbols that trade at the same hours. Only the first one's have a volume. */
async function fetchSessions(symbols: readonly string[]): Promise<Map<string, Map<number, TimedBar>>> {
  const [first, ...others] = symbols;
  const result = (await askChart(first, {
    range: "5d", interval: "30m", ...(others.length ? { comparisons: others.join(",") } : {}),
  }))?.result;
  const out = new Map<string, Map<number, TimedBar>>();
  if (!result) return out;
  const byDay = (r: YahooChartResult) => combine(timedBars(r, "30m"), (t) => dayAt(t, result.meta));
  out.set(first, byDay(result));
  for (const c of result.comparisons ?? []) {
    if (c.symbol) out.set(c.symbol, byDay({ timestamp: result.timestamp, indicators: { quote: [c] } }));
  }
  return out;
}

/**
 * Daily bars with the `missing` days put in. Intraday bars lack the closing
 * auction: the official closes come from the quote and its daily change. They
 * also lack part of the volume, so it is scaled by what they lacked on the
 * days around (6% off in the middle of 561 cases, 16% unscaled); without any
 * volume it is the average of the last 20 sessions.
 */
function withSessions(
  bars: TimedBar[], missing: number[], sessions: Map<number, TimedBar>, meta: YahooChartMeta = {},
): TimedBar[] {
  const { regularMarketPrice: price, regularMarketTime: at, regularMarketChangePercent: chg, regularMarketVolume } = meta;
  const today = typeof at === "number" ? dayAt(at, meta) : NaN;
  const before = Math.max(...[...sessions.keys()].filter((day) => day < today));
  const ratios = bars.slice(-10).flatMap((b) => {
    const day = dayAt(b.t, meta), seen = sessions.get(day)?.volume;
    return seen && day !== today ? [b.volume / seen] : [];
  }).sort((x, y) => x - y);
  const recent = bars.slice(-21, -1);
  const made = new Map<number, TimedBar>();
  for (const day of missing) {
    const s = sessions.get(day);
    if (!s) continue;   // no trading that day
    let close = s.close;
    if (typeof price === "number" && day === today) close = price;
    else if (typeof price === "number" && typeof chg === "number" && chg > -100 && day === before) close = price / (1 + chg / 100);
    const official = day === today ? regularMarketVolume : null;
    const volume = official || s.volume * (ratios[ratios.length >> 1] ?? 1) ||
      recent.reduce((sum, b) => sum + b.volume, 0) / (recent.length || 1);
    made.set(day, {
      ...s, close, high: Math.max(s.high, close), low: Math.min(s.low, close), volume: Math.round(volume),
      ...(official ? {} : { volumeEstimated: true }),
    });
  }
  if (!made.size) return bars;
  return [...bars.filter((b) => !made.has(dayAt(b.t, meta))), ...made.values()].sort((x, y) => x.t - y.t);
}

/**
 * Daily bars of several stocks with no session missing: one request each, and
 * one more per six of those that lack one. A stock that got no answer to
 * either request is left out: old numbers are better than a day short.
 */
export async function fetchDailyBars(symbols: readonly string[], range = "1y"): Promise<Map<string, YahooBar[]>> {
  const series = new Map<string, { bars: TimedBar[]; missing: number[]; meta?: YahooChartMeta }>();
  await Promise.allSettled(symbols.map(async (symbol) => {
    const result = (await askChart(symbol, { range, interval: "1d" }))?.result;
    const daily = result && dailySeries(symbol, result);
    if (daily?.bars.length) series.set(symbol, { ...daily, meta: result?.meta });
  }));

  const byZone = new Map<string, string[]>();
  for (const [symbol, { missing, meta }] of series) {
    const zone = meta?.exchangeTimezoneName ?? symbol;
    if (missing.length) byZone.set(zone, [...(byZone.get(zone) ?? []), symbol]);
  }
  const sessions = new Map<string, Map<number, TimedBar>>();
  const batches: Promise<void>[] = [];
  for (const list of byZone.values()) {
    for (let i = 0; i < list.length; i += SESSION_BATCH) {
      batches.push(fetchSessions(list.slice(i, i + SESSION_BATCH)).then((got) => {
        for (const [symbol, s] of got) sessions.set(symbol, s);
      }));
    }
  }
  await Promise.allSettled(batches);

  const out = new Map<string, YahooBar[]>();
  for (const [symbol, { bars, missing, meta }] of series) {
    const found = sessions.get(symbol);
    if (missing.length && !found) continue;
    const whole = found ? withSessions(bars, missing, found, meta) : bars;
    out.set(symbol, whole.map(({ t, ...bar }) => ({ date: new Date(t * 1000).toISOString().slice(0, 10), ...bar })));
  }
  return out;
}

// ── Chart page ───────────────────────────────────────────────────────────────

export interface ChartSeries {
  name: string;
  currency: string;
  /** The exchange's time zone, e.g. "America/New_York". */
  tz: string;
  price: number | null;
  /** The quote's official daily change. */
  chg_pct: number | null;
  /** Decimals to show prices with. */
  dp: number;
  /** [start (epoch seconds), open, high, low, close, volume], oldest first. */
  bars: number[][];
}

// How far back each timeframe goes. Yahoo has 60 days of 5- to 30-minute bars.
// Markets open around the clock (crypto, futures, currencies) have three to
// five times the bars of a stock; `allDay` keeps them within the Worker's CPU
// time. With range=max Yahoo answers in quarters whatever the interval, so
// the long ones ask for dates.
const CHART_TF: Record<string, { interval: string; range?: string; allDay?: string; years?: number }> = {
  "5m":  { interval: "5m", range: "1mo", allDay: "5d" },
  "15m": { interval: "15m", range: "60d", allDay: "15d" },
  "30m": { interval: "30m", range: "60d", allDay: "1mo" },
  "1h":  { interval: "60m", range: "1y", allDay: "3mo" },
  "1d":  { interval: "1d", range: "5y" },
  "1w":  { interval: "1wk", years: 20 },
  "1m":  { interval: "1mo", years: 50 },
};

/**
 * Candles for the chart page. `bars` is empty for a symbol Yahoo doesn't
 * know; null means Yahoo didn't answer.
 */
export async function fetchChartSeries(symbol: string, tf: string): Promise<ChartSeries | null> {
  const { interval, range, allDay, years } = CHART_TF[tf] ?? CHART_TF["1d"];
  const now = Math.floor(Date.now() / 1000);
  const span: Record<string, string> = years
    // Rounded to the hour, so the edge cache can answer a repeat.
    ? { period1: String(Math.max(0, Math.floor(now / 3600) * 3600 - years * 31_557_600)), period2: String(Math.ceil(now / 3600) * 3600) }
    : { range: (allDay && ALL_DAY_RE.test(symbol) ? allDay : range) as string };
  // Weeks and months lack the sessions that the daily series lacks.
  const [answer, recent] = await Promise.all([
    askChart(symbol, { ...span, interval }),
    years && !ALL_DAY_RE.test(symbol) ? askChart(symbol, { range: "3mo", interval: "1d" }) : null,
  ]);
  if (!answer) return null;

  const { result } = answer;
  const meta = result?.meta ?? {};
  let bars: TimedBar[] = [];
  if (result) bars = interval === "1d" ? (await wholeDaily(symbol, result)).bars : timedBars(result, interval);
  if (recent) await fillPeriods(symbol, bars, recent.result, interval);
  // Weeks and months are stamped with midnight at the exchange, days with the
  // open. Use the open for all, so a line keeps its bars across timeframes.
  if (years) {
    const offset = meta.gmtoffset ?? 0;
    const timeOfDay = (t: number) => (((t + offset) % 86400) + 86400) % 86400;
    const open = timeOfDay(meta.currentTradingPeriod?.regular?.start ?? -offset);
    for (const b of bars) {
      const at = timeOfDay(b.t);
      // 1:00 and 23:00 are midnights from the other side of a clock change;
      // any other time is a quote that got a bar of its own.
      b.t += (at === 0 || at === 3600 || at === 82800 ? 0 : -at) + open;
    }
  }

  // Yahoo's hint is too short for coins worth tiny fractions of a dollar:
  // show at least four digits of the price itself.
  const last = meta.regularMarketPrice ?? bars[bars.length - 1]?.close ?? 1;
  const dp = Math.min(10, Math.max(0, meta.priceHint ?? 2, last > 0 && last < 1 ? Math.ceil(-Math.log10(last)) + 3 : 0));
  const scale = 10 ** Math.max(4, dp + 1);
  const round = (v: number) => Math.round(v * scale) / scale;
  return {
    name: (meta.longName || meta.shortName || "").replace(/\s+/g, " ").trim(),
    currency: meta.currency ?? "",
    tz: meta.exchangeTimezoneName ?? "UTC",
    price: meta.regularMarketPrice ?? null,
    chg_pct: meta.regularMarketChangePercent ?? null,
    dp,
    // Some old bars have an open or close outside their range.
    bars: bars.map((b) => [
      b.t, round(b.open), round(Math.max(b.high, b.open, b.close)), round(Math.min(b.low, b.open, b.close)),
      round(b.close), b.volume,
    ]),
  };
}

/** One symbol's daily bars with the sessions Yahoo left out, and which days those were. */
async function wholeDaily(symbol: string, result: YahooChartResult): Promise<{ bars: TimedBar[]; missing: number[] }> {
  const { bars, missing } = dailySeries(symbol, result);
  const sessions = missing.length ? (await fetchSessions([symbol]).catch(() => null))?.get(symbol) : null;
  return sessions ? { bars: withSessions(bars, missing, sessions, result.meta), missing } : { bars, missing: [] };
}

/** Adds up the weeks or months again that lack a session, from three months of daily bars. */
async function fillPeriods(symbol: string, bars: TimedBar[], recent: YahooChartResult | undefined, interval: string): Promise<void> {
  if (!recent || !bars.length) return;
  const { bars: daily, missing } = await wholeDaily(symbol, recent);
  const period = (t: number) => interval === "1mo" ? monthAt(t, recent.meta) : Math.floor((dayAt(t, recent.meta) + 3) / 7);   // Monday to Sunday
  const lacking = new Set(daily.filter((b) => missing.includes(dayAt(b.t, recent.meta))).map((b) => period(b.t)));
  if (!lacking.size) return;
  for (const [key, sum] of combine(daily, period)) {
    if (!lacking.has(key)) continue;
    const i = bars.findIndex((b) => period(b.t + 3600) === key);
    if (i < 0) bars.push(sum); else bars[i] = { ...sum, t: bars[i].t };
  }
}
