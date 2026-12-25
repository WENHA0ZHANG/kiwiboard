// ── Daily market scan (Phase 4 of docs/algorithm-v2-plan.md; v3 2026-12) ───
// Runs the Worker's own watchlist rules — computeMetrics (Special Focus score,
// structural stops, Leaders / Momentum screens) and detectSetups (EP gap,
// tight pullback, 21 EMA pullback, IPO base) — after the US close on every
// S&P 500 and Nasdaq 100 stock plus every US-listed stock with a $500M market
// cap, a $2 price and $20M of average daily trading (from Yahoo's screener),
// then:
//   1. stores in D1 `market_scan`, per stock, its Trade Plan entry (S&P 500 /
//      Nasdaq 100 names, and IPO bases anywhere) and/or its screen result
//      (served by /api/market-scan, shown in the Watchlist page's Market Scan);
//   2. stores the industry themes and momentum breadth, each stock's market
//      cap and shares (the Worker's screens read them for watchlist names)
//      and the industries it looked up, in kv_store;
//   3. logs Special Focus names (score ≥ 4) among those entries to
//      `signal_log` with source "scan": one open signal per symbol, names on
//      the default watchlist left to the Worker's own log;
//   4. re-grades the open "scan" signals with the backtest's exits.
//
// esbuild bundles it from the Worker's TypeScript, so the rules exist once:
//   npx esbuild cloudflare/scan/market-scan.ts --bundle --platform=node --format=cjs \
//     --outfile=cloudflare/scan/dist/market-scan.cjs
//   node cloudflare/scan/dist/market-scan.cjs [options]
//
// Options:
//   --dry-run          no D1 at all: scan and print (stress from --stress N)
//   --sql-out FILE     also write the SQL it sends (or would send) to FILE
//   --symbols A,B      scan only these (testing; nothing is stored)
//   --core-only        skip Yahoo's screener: S&P 500 and Nasdaq 100 only
//   --force            scan even if this session's scan is already stored
// Environment: CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_D1_TOKEN (an API token
// whose only permission is D1 edit); D1_DATABASE_ID overrides the id in
// cloudflare/worker/wrangler.toml, D1_QUERY_URL the whole API endpoint (for
// a local test double). SCAN_FORCE / SCAN_DRY_RUN = "true" act like the
// flags (used by the workflow's manual run).

import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { computeMetrics, FOCUS_MIN, RULES } from "../worker/src/lib/analysis";
import type { WatchMetrics } from "../worker/src/lib/analysis";
import { lastBarComplete, nyClock } from "../worker/src/lib/market-clock";
import {
  SCAN_INDUSTRY_KEY, SCAN_KEEP_DAYS, SCAN_META_KEY, SCAN_STATUS_KEY, SCAN_THEMES_KEY, SCAN_UNIVERSE, THEME_LOOKBACK,
  buildThemes, scanCandidate, screenRow, sortCandidates, sortScreens,
} from "../worker/src/lib/market-scan";
import type {
  ScanCandidate, ScanMetaRow, ScanStatus, ScanThemes, ScreenRow, StoredScanRow, ThemeInput,
} from "../worker/src/lib/market-scan";
import { screenAt } from "../worker/src/lib/screens";
import type { ScreenMeta } from "../worker/src/lib/screens";
import {
  GRADE_COLS, INSERT_SIGNAL_SQL, SIGNAL_COLS, UPDATE_SIGNAL_SQL, gradeSignal, signalChanged, signalsFromMetrics,
} from "../worker/src/lib/signal-log";
import type { SignalRow } from "../worker/src/lib/signal-log";
import { fetchDailyBars } from "../worker/src/lib/yahoo";
import type { YahooBar } from "../worker/src/lib/yahoo";

// ── Options ──────────────────────────────────────────────────────────────────
const argv = process.argv.slice(2);
const flag = (name: string) => argv.includes(name);
const option = (name: string) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
const envOn = (name: string) => (process.env[name] ?? "").toLowerCase() === "true";

const DRY_RUN = flag("--dry-run") || envOn("SCAN_DRY_RUN");
const FORCE = flag("--force") || envOn("SCAN_FORCE");
const SQL_OUT = option("--sql-out");
const ONLY = option("--symbols")?.split(",").map((s) => s.trim().toUpperCase()).filter(Boolean);
const STRESS_ARG = option("--stress");
const CORE_ONLY = flag("--core-only") || envOn("SCAN_CORE_ONLY");

const ACCOUNT = process.env.CLOUDFLARE_ACCOUNT_ID ?? "";
const TOKEN = process.env.CLOUDFLARE_D1_TOKEN ?? "";

/** Below this share of the universe with fresh bars, the scan isn't stored. */
const MIN_COVERAGE = 0.9;
/** The kv rows the scan writes must stay under D1's 100 KB statement limit. */
const MAX_KV_BYTES = 95_000;

function databaseId(): string {
  if (process.env.D1_DATABASE_ID) return process.env.D1_DATABASE_ID;
  const toml = readFileSync(join(__dirname, "..", "..", "worker", "wrangler.toml"), "utf8");
  const m = toml.match(/^\s*database_id\s*=\s*"([0-9a-f-]{36})"/m);
  if (!m) throw new Error("database_id not found in cloudflare/worker/wrangler.toml");
  return m[1];
}

// ── Yahoo: the Worker's fetchDailyBars, paced ───────────────────────────────
// Yahoo answers bursts with 429. Every chart request goes through this
// wrapper: a few at a time, spaced out, and on 429 everyone waits and the
// spacing doubles (it relaxes again after a run of successes). The bars are
// still parsed by the Worker's own code.
const realFetch = globalThis.fetch.bind(globalThis);
const YAHOO_CHART = "query1.finance.yahoo.com/v8/finance/chart/";
const pace = { gapMs: 150, minGapMs: 150, maxGapMs: 3000, nextAt: 0, okStreak: 0 };
const lastStatus = new Map<string, number>();   // chart URL symbol → last HTTP status (0 = network error)
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function pacedFetch(input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]): Promise<Response> {
  const url = String(input instanceof Request ? input.url : input);
  if (!url.includes(YAHOO_CHART)) return realFetch(input, init);
  const sym = decodeURIComponent(url.split(YAHOO_CHART)[1].split("?")[0]);
  const { cf: _cf, ...rest } = (init ?? {}) as Record<string, unknown>;
  let last: Response | null = null;
  for (let attempt = 0; attempt < 6; attempt++) {
    const wait = pace.nextAt - Date.now();
    pace.nextAt = Math.max(Date.now(), pace.nextAt) + pace.gapMs;
    if (wait > 0) await sleep(wait);
    try {
      const resp = await realFetch(url, { ...(rest as RequestInit), signal: AbortSignal.timeout(20_000) });
      lastStatus.set(sym, resp.status);
      if (resp.ok || resp.status === 404) {
        if (resp.ok && ++pace.okStreak >= 25) { pace.gapMs = Math.max(pace.minGapMs, pace.gapMs * 0.8); pace.okStreak = 0; }
        return resp;
      }
      last = resp;
      if (resp.status === 429) {
        pace.gapMs = Math.min(pace.maxGapMs, pace.gapMs * 2);
        pace.okStreak = 0;
        pace.nextAt = Date.now() + Math.min(60_000, 4000 * 2 ** attempt);   // everyone backs off
      } else if (resp.status < 500) {
        return resp;   // other 4xx: no point retrying
      }
    } catch {
      lastStatus.set(sym, 0);
    }
    await sleep(Math.min(30_000, 1000 * 2 ** attempt) + Math.random() * 500);
  }
  return last ?? new Response(null, { status: 599 });
}
globalThis.fetch = pacedFetch as typeof fetch;

/** As the Worker scores a symbol, with the sessions Yahoo leaves out put back: one more request per six stocks. */
async function fetchAll(symbols: string[], concurrency = 2): Promise<Map<string, YahooBar[]>> {
  const out = new Map<string, YahooBar[]>();
  let i = 0;
  let done = 0;
  const worker = async () => {
    while (i < symbols.length) {
      const batch = symbols.slice(i, i += 6);
      for (const [sym, bars] of await fetchDailyBars(batch, "2y")) out.set(sym, bars);
      done += batch.length;
      if (done % 120 < batch.length) console.log(`  fetched ${done}/${symbols.length} (gap ${Math.round(pace.gapMs)} ms)`);
    }
  };
  await Promise.all(Array.from({ length: concurrency }, worker));
  return out;
}

// ── The wider universe: Yahoo's screener ────────────────────────────────────
// Yahoo's predefined screeners answer without a session cookie. "Most
// shorted stocks" pages through nearly every US-listed equity (≈ 3,800) with
// its market cap, shares and average volumes; "most actives" and "day
// gainers" add the day's movers. The scan takes every stock on a US exchange
// (no OTC) with a $500M market cap, a $2 price and $20M of average daily
// trading over 3 months or 10 days: the screens and themes need it, and the
// Momentum screen itself asks for $50M.
const SCREENER_URL = "https://query1.finance.yahoo.com/v1/finance/screener/predefined/saved";
const SCREENERS = ["most_shorted_stocks", "most_actives", "day_gainers"];
const US_EXCHANGES = new Set(["NYQ", "NMS", "NGM", "NCM", "ASE", "PCX", "BTS"]);
const WIDE_RULES = { cap: 500e6, price: 2, dollarVol: 20e6 } as const;
/** Fewer quotes than this means the screener answered only in part: fall back to the last universe. */
const MIN_SCREENER_QUOTES = 2500;
const YAHOO_HEADERS = { "User-Agent": "Mozilla/5.0", Accept: "application/json" };

interface ScreenerQuote {
  symbol?: string; quoteType?: string; exchange?: string; marketCap?: number; sharesOutstanding?: number;
  averageDailyVolume3Month?: number; averageDailyVolume10Day?: number; regularMarketPrice?: number;
}

async function fetchJson(url: string, tries = 4): Promise<unknown> {
  for (let attempt = 0; attempt < tries; attempt++) {
    try {
      const resp = await realFetch(url, { headers: YAHOO_HEADERS, signal: AbortSignal.timeout(30_000) });
      if (resp.ok) return await resp.json();
      if (resp.status !== 429 && resp.status < 500) return null;
    } catch { /* retry */ }
    await sleep(2000 * (attempt + 1) + Math.random() * 500);
  }
  return null;
}

async function fetchScreener(id: string): Promise<ScreenerQuote[]> {
  const out: ScreenerQuote[] = [];
  for (let start = 0, page = 0; page < 40; page++) {
    const data = await fetchJson(`${SCREENER_URL}?scrIds=${id}&count=250&start=${start}`) as
      { finance?: { result?: Array<{ total?: number; quotes?: ScreenerQuote[] }> } } | null;
    const res = data?.finance?.result?.[0];
    if (!res || !Array.isArray(res.quotes)) throw new Error(`screener ${id} stopped at ${start}`);
    out.push(...res.quotes);
    start += res.quotes.length;
    if (!res.quotes.length || start >= (res.total ?? 0)) break;
    await sleep(400);
  }
  return out;
}

interface Universe { core: Set<string>; symbols: string[]; meta: Map<string, ScreenMeta>; source: string }

/** S&P 500 + Nasdaq 100, plus the screener's stocks; market caps for all of them. */
async function buildUniverse(previous: ScanMetaRow | null): Promise<Universe> {
  const core = new Set(SCAN_UNIVERSE);
  const meta = new Map<string, ScreenMeta>();
  // Last scan's caps first: they stand in for names today's screener left out.
  for (const [sym, [capM, sharesK]] of Object.entries(previous?.caps ?? {})) {
    meta.set(sym, { market_cap: capM * 1e6, shares: sharesK == null ? null : sharesK * 1e3 });
  }
  if (CORE_ONLY) return { core, symbols: [...core].sort(), meta, source: "core only" };

  const quotes = new Map<string, ScreenerQuote>();
  for (const id of SCREENERS) {
    try {
      for (const q of await fetchScreener(id)) if (q?.symbol && !quotes.has(q.symbol)) quotes.set(q.symbol, q);
    } catch (e) {
      console.warn(`Yahoo screener: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  const wide = new Set<string>();
  for (const q of quotes.values()) {
    const sym = q.symbol!;
    const cap = q.marketCap ?? 0;
    const px = q.regularMarketPrice ?? 0;
    if (cap > 0) meta.set(sym, { market_cap: cap, shares: q.sharesOutstanding ?? null });
    const dv = Math.max(q.averageDailyVolume3Month ?? 0, q.averageDailyVolume10Day ?? 0) * px;
    if (q.quoteType === "EQUITY" && US_EXCHANGES.has(q.exchange ?? "") && /^[A-Z][A-Z0-9-]{0,9}$/.test(sym) &&
        cap >= WIDE_RULES.cap && px >= WIDE_RULES.price && dv >= WIDE_RULES.dollarVol) wide.add(sym);
  }
  if (quotes.size >= MIN_SCREENER_QUOTES) {
    return { core, symbols: [...new Set([...core, ...wide])].sort(), meta, source: `Yahoo screener (${quotes.size} quotes)` };
  }
  // A partial answer: rescan what the last scan covered.
  const last = Object.keys(previous?.caps ?? {}).filter((s) => /^[A-Z][A-Z0-9-]{0,9}$/.test(s));
  console.warn(`Yahoo screener returned ${quotes.size} quotes; using the last scan's ${last.length} names`);
  return { core, symbols: [...new Set([...core, ...last])].sort(), meta, source: `last scan (screener ${quotes.size})` };
}

// ── Industries, for the themes ──────────────────────────────────────────────
// Yahoo's symbol search carries each stock's sector and industry. The scan
// keeps what it has looked up in one kv row and asks only for symbols it
// hasn't seen (a few a day once the first run has filled it; a new listing
// without an industry yet is asked again after a week).
interface IndustryStore { names: Array<[string, string | null]>; sym: Record<string, number>; miss: Record<string, string> }
const MAX_LOOKUPS = 3000;
const RETRY_MISS_DAYS = 7;

async function lookupIndustries(store: IndustryStore, symbols: string[], today: string): Promise<number> {
  const index = new Map(store.names.map(([ind, sec], i) => [`${ind}|${sec ?? ""}`, i]));
  const due = symbols.filter((s) => !(s in store.sym) && !(store.miss[s] && store.miss[s] > addDays(today, -RETRY_MISS_DAYS)))
    .slice(0, MAX_LOOKUPS);
  let found = 0;
  let i = 0;
  let nextAt = 0;
  const worker = async () => {
    while (i < due.length) {
      const sym = due[i++];
      const wait = nextAt - Date.now();
      nextAt = Math.max(Date.now(), nextAt) + 250;
      if (wait > 0) await sleep(wait);
      const data = await fetchJson(`https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(sym)}` +
        "&quotesCount=6&newsCount=0&listsCount=0&enableFuzzyQuery=false", 3) as
        { quotes?: Array<{ symbol?: string; industry?: string; industryDisp?: string; sector?: string; sectorDisp?: string }> } | null;
      if (!data) continue;   // no answer: ask again next run
      const q = (data.quotes ?? []).find((x) => x.symbol === sym);
      const ind = q?.industryDisp || q?.industry;
      if (!ind) { store.miss[sym] = today; continue; }
      const sec = q?.sectorDisp || q?.sector || null;
      const key = `${ind}|${sec ?? ""}`;
      let k = index.get(key);
      if (k == null) { k = store.names.length; store.names.push([ind, sec]); index.set(key, k); }
      store.sym[sym] = k;
      delete store.miss[sym];
      found++;
    }
  };
  if (due.length) {
    console.log(`Looking up ${due.length} industries…`);
    await Promise.all(Array.from({ length: 3 }, worker));
  }
  return found;
}

// ── D1 through Cloudflare's HTTP API ────────────────────────────────────────
// Statements are sent fully written out (no bound parameters: the API takes
// parameters only as strings). Every value goes through lit(): numbers as
// numbers, text (tickers and industry names from Yahoo, JSON payloads) as a
// quoted literal with its quotes doubled, which is all SQLite string
// literals need.
function lit(v: unknown): string {
  if (v == null) return "NULL";
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : "NULL";
  if (typeof v === "boolean") return v ? "1" : "0";
  return `'${String(v).replace(/'/g, "''")}'`;
}
/** Fills the `?` placeholders of a Worker statement (none sit inside quotes). */
function bindLiterals(sql: string, params: unknown[]): string {
  let k = 0;
  const out = sql.replace(/\?/g, () => lit(params[k++]));
  if (k !== params.length) throw new Error(`bindLiterals: ${k} placeholders, ${params.length} values`);
  return out;
}

interface D1Result { results: Array<Record<string, unknown>>; success: boolean; meta?: { rows_read?: number; rows_written?: number } }
const d1Stats = { requests: 0, rowsRead: 0, rowsWritten: 0 };

async function d1(statements: string[]): Promise<D1Result[]> {
  if (!statements.length) return [];
  const url = process.env.D1_QUERY_URL ||   // a local stand-in, for tests
    `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/d1/database/${databaseId()}/query`;
  for (let attempt = 0; ; attempt++) {
    const resp = await realFetch(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" },
      body: JSON.stringify({ batch: statements.map((sql) => ({ sql })) }),
      signal: AbortSignal.timeout(30_000),
    });
    const data = await resp.json().catch(() => null) as { success?: boolean; result?: D1Result[]; errors?: unknown } | null;
    if (resp.ok && data?.success && Array.isArray(data.result)) {
      d1Stats.requests++;
      for (const r of data.result) { d1Stats.rowsRead += r.meta?.rows_read ?? 0; d1Stats.rowsWritten += r.meta?.rows_written ?? 0; }
      return data.result;
    }
    const why = `D1 API HTTP ${resp.status}: ${JSON.stringify(data?.errors ?? null).slice(0, 400)}`;
    if (attempt >= 2 || (resp.status >= 400 && resp.status < 500 && resp.status !== 429)) throw new Error(why);
    console.warn(`${why}; retrying`);
    await sleep(3000 * (attempt + 1));
  }
}

// ── The scan ─────────────────────────────────────────────────────────────────
function addDays(date: string, k: number): string {
  return new Date(Date.parse(date + "T00:00:00Z") + k * 864e5).toISOString().slice(0, 10);
}

/** The session whose close the scan expects: today after 16:15 New York, else the weekday before. */
function expectedSession(now: Date): string {
  const ny = nyClock(now);
  let d = ny.date;
  const weekday = (x: string) => { const g = new Date(x + "T12:00:00Z").getUTCDay(); return g >= 1 && g <= 5; };
  if (weekday(d) && ny.minutes >= 16 * 60 + 15) return d;
  do { d = addDays(d, -1); } while (!weekday(d));
  return d;
}

/** Most common last-bar date: the session the data reaches. */
function sessionOf(bars: Map<string, YahooBar[]>): string | null {
  const count = new Map<string, number>();
  for (const b of bars.values()) { const d = b[b.length - 1].date; count.set(d, (count.get(d) ?? 0) + 1); }
  return [...count.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? 1 : -1))[0]?.[0] ?? null;
}

function fmt(v: number | null | undefined, d = 2): string {
  return v == null || !Number.isFinite(v) ? "—" : v.toFixed(d);
}

async function main(): Promise<void> {
  const t0 = Date.now();
  const now = new Date();
  const useD1 = !DRY_RUN;
  if (useD1 && (!ACCOUNT || !TOKEN)) {
    throw new Error("CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_D1_TOKEN must be set (repository secrets); use --dry-run to scan without D1");
  }

  // 1) What the Worker's scoring reads (as loadWatchContext in index.ts),
  //    the default watchlist, the open signals and the last scan.
  let stress: number | null = STRESS_ARG != null ? Number(STRESS_ARG) : null;
  let spy6m: number | null = null;
  let watchlist = new Set<string>();
  let active: SignalRow[] = [];
  let previous: ScanStatus | null = null;
  let prevMeta: ScanMetaRow | null = null;
  let industries: IndustryStore = { names: [], sym: {}, miss: {} };
  const INDUSTRY_FILE = option("--industries");   // testing: a local copy instead of the kv row
  if (INDUSTRY_FILE) {
    try { industries = JSON.parse(readFileSync(INDUSTRY_FILE, "utf8")) as IndustryStore; } catch { /* start empty */ }
  }
  if (useD1) {
    const [regime, spx, wl, act, last, metaRow, indRow] = await d1([
      "SELECT value FROM kv_store WHERE key = 'regime:current'",
      "SELECT meta_json FROM observations WHERE indicator_id = 'sp500_off_high' ORDER BY as_of DESC LIMIT 1",
      "SELECT symbol FROM watchlist",
      "SELECT * FROM signal_log WHERE status IN ('pending','open')",
      `SELECT value FROM kv_store WHERE key = ${lit(SCAN_STATUS_KEY)}`,
      `SELECT value FROM kv_store WHERE key = ${lit(SCAN_META_KEY)}`,
      `SELECT value FROM kv_store WHERE key = ${lit(SCAN_INDUSTRY_KEY)}`,
    ]);
    try {
      const r = JSON.parse(String(regime.results[0]?.value ?? "null")) as { version?: number; stress_count?: number } | null;
      if (STRESS_ARG == null && r?.version === 2 && typeof r.stress_count === "number") stress = r.stress_count;
    } catch { /* keep null */ }
    try {
      const meta = JSON.parse(String(spx.results[0]?.meta_json ?? "null")) as { chg_6m_pct?: number } | null;
      if (typeof meta?.chg_6m_pct === "number") spy6m = meta.chg_6m_pct;
    } catch { /* keep null */ }
    watchlist = new Set(wl.results.map((r) => String(r.symbol)));
    active = act.results as unknown as SignalRow[];
    try { previous = JSON.parse(String(last.results[0]?.value ?? "null")) as ScanStatus | null; } catch { previous = null; }
    try { prevMeta = JSON.parse(String(metaRow.results[0]?.value ?? "null")) as ScanMetaRow | null; } catch { prevMeta = null; }
    if (!INDUSTRY_FILE) {
      try {
        const v = JSON.parse(String(indRow.results[0]?.value ?? "null")) as IndustryStore | null;
        if (v?.names && v.sym) industries = { names: v.names, sym: v.sym, miss: v.miss ?? {} };
      } catch { /* start empty */ }
    }
  }

  const expected = expectedSession(now);
  if (!FORCE && !ONLY && previous?.scan_date === expected) {
    console.log(`Scan for ${expected} already stored at ${previous.finished_at}; nothing to do (use --force to rerun).`);
    return;
  }

  // 2) The universe and its market caps, then bars for it plus the symbols
  //    of open "scan" signals that left it.
  const wide = await buildUniverse(prevMeta);
  const core = wide.core;
  const scanActive = active.filter((a) => a.source === "scan");
  const universe = ONLY ?? wide.symbols;
  const extra = [...new Set(scanActive.map((a) => a.symbol))].filter((s) => !universe.includes(s));
  console.log(`Scanning ${universe.length} symbols from ${wide.source} (${universe.filter((s) => core.has(s)).length} S&P 500 / Nasdaq 100, ` +
    `+${extra.length} with open scan signals); stress ${stress ?? "n/a"}, SPY 6m ${spy6m ?? "n/a"}`);
  const bars = await fetchAll([...universe, ...extra]);
  const failed = [...universe, ...extra].filter((s) => !bars.has(s));
  const session = sessionOf(bars);
  if (!session) throw new Error(`No bars at all (${failed.length} failed; last HTTP statuses: ${[...new Set(lastStatus.values())].join(",")})`);

  // 3) Industries for the themes (only the symbols not looked up before).
  const today = nyClock(now).date;
  const indBefore = JSON.stringify(industries);
  const indFound = ONLY ? 0 : await lookupIndustries(industries, universe, today);
  const industryOf = (sym: string): [string | null, string | null] => {
    const k = industries.sym[sym];
    const v = k == null ? undefined : industries.names[k];
    return v ? [v[0], v[1]] : [null, null];
  };

  // 4) Score every stock whose bars reach that session: its Trade Plan entry
  //    (S&P 500 / Nasdaq 100, or an IPO base), its screens, and the screens
  //    THEME_LOOKBACK sessions earlier for the themes' trend.
  const candidates: ScanCandidate[] = [];
  const screens: ScreenRow[] = [];
  const themeInputs: ThemeInput[] = [];
  const scored: Array<{ m: WatchMetrics; b: YahooBar[]; complete: boolean; core: boolean }> = [];
  const errors: string[] = [];
  let behind = 0;
  for (const sym of universe) {
    const b = bars.get(sym);
    if (!b) continue;
    if (b[b.length - 1].date !== session) { behind++; continue; }
    const complete = lastBarComplete(b, now);
    const meta = wide.meta.get(sym) ?? null;
    let m: WatchMetrics;
    try {
      m = computeMetrics(sym, b, { stress, spy6m, lastBarComplete: complete, meta });
    } catch (e) {
      // One stock's odd history must not stop the scan (e.g. the pattern
      // code throws on a listing with exactly 100 daily bars).
      errors.push(`${sym} (${b.length} bars): ${e instanceof Error ? e.message : String(e)}`);
      continue;
    }
    const isCore = core.has(sym);
    scored.push({ m, b, complete, core: isCore });
    const c = scanCandidate(m, isCore);
    if (c) candidates.push(c);
    // The screen lists flag any setup or base, also where it doesn't make the Setups list.
    const [industry, sector] = industryOf(sym);
    const row = screenRow(m, industry, (isCore ? c : scanCandidate(m))?.setup ?? null);
    if (row) screens.push(row);
    if (m.screen) {
      const t = complete ? b.length - 1 : b.length - 2;
      const tp = t - THEME_LOOKBACK;
      const scale = tp >= 0 && b[t].close > 0 ? b[tp].close / b[t].close : 1;
      const prev = tp >= 20 ? screenAt(b, tp, meta && {
        market_cap: meta.market_cap == null ? null : meta.market_cap * scale, shares: meta.shares,
      }) : null;
      themeInputs.push({
        symbol: sym, industry, sector, price: b[t]?.close ?? null, now: m.screen,
        prevPrice: tp >= 0 ? b[tp].close : null, prev,
      });
    }
  }
  const coverage = scored.length / universe.length;
  const sorted = sortCandidates(candidates);
  const screenRows = sortScreens(screens);
  // The scan's date is the finished bar its setups read: today's session
  // after the close, the one before while a session is still trading.
  const scanDate = scored.length && !scored[0].complete ? scored[0].b[scored[0].b.length - 2].date : session;
  const themes: ScanThemes = buildThemes(scanDate, themeInputs);

  // 4) Grade the open scan signals, then log new Special Focus names.
  const changed: SignalRow[] = [];
  for (const sig of scanActive) {
    const b = bars.get(sig.symbol);
    if (!b) continue;
    const next = gradeSignal(sig, b, lastBarComplete(b, now));
    if (signalChanged(sig, next)) changed.push(next);
  }
  const stillActive = new Set(active.filter((a) => {
    const c = changed.find((x) => x.id === a.id);
    return !c || c.status === "pending" || c.status === "open";
  }).map((a) => a.symbol));
  const fresh: SignalRow[] = [];
  for (const { m, b, complete, core: isCore } of scored) {
    if (m.focus_score < FOCUS_MIN || watchlist.has(m.symbol) || stillActive.has(m.symbol)) continue;
    // Outside the S&P 500 / Nasdaq 100 only IPO bases are logged, as they are listed.
    const sigs = signalsFromMetrics(m, b, complete, "scan").filter((x) => isCore || x.setup === "IPO");
    for (const sig of sigs.slice(0, 1)) fresh.push(gradeSignal(sig, b, complete));
  }

  // 5) Statements. A scan with poor coverage stores only the grades.
  const stamp = new Date().toISOString();
  const store = coverage >= MIN_COVERAGE;
  const sql: string[] = [];
  // One kv row per statement; a row over D1's limit is left out (the last one stays).
  const kv = (key: string, value: unknown): string[] => {
    const text = JSON.stringify(value);
    if (text.length > MAX_KV_BYTES) {
      console.warn(`kv ${key} is ${text.length} bytes, over the ${MAX_KV_BYTES} limit; not written`);
      return [];
    }
    return [`INSERT INTO kv_store (key, value, updated_at) VALUES (${lit(key)}, ${lit(text)}, datetime('now')) ` +
      "ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at"];
  };
  // One row per stock with an entry and/or a screen result.
  const rows = new Map<string, StoredScanRow & { score: number }>();
  for (const c of sorted) rows.set(c.symbol, { v: 3, c, s: null, score: c.score });
  for (const r of screenRows) {
    const x = rows.get(r.symbol);
    if (x) x.s = r; else rows.set(r.symbol, { v: 3, c: null, s: r, score: r.score });
  }
  if (store) {
    sql.push(`DELETE FROM market_scan WHERE scan_date = ${lit(scanDate)} OR scan_date < ${lit(addDays(scanDate, -SCAN_KEEP_DAYS))}`);
    const list = [...rows.entries()];
    for (let i = 0; i < list.length; i += 25) {
      const values = list.slice(i, i + 25).map(([sym, { score, ...payload }]) =>
        `(${[scanDate, sym, score, JSON.stringify(payload), stamp].map(lit).join(", ")})`);
      sql.push(`INSERT INTO market_scan (scan_date, symbol, focus_score, payload_json, created_at) VALUES\n${values.join(",\n")}`);
    }
  }
  for (const r of changed) sql.push(bindLiterals(UPDATE_SIGNAL_SQL, [...GRADE_COLS.map((k) => r[k]), stamp, r.id ?? -1]));
  if (store) {
    for (const r of fresh) sql.push(bindLiterals(INSERT_SIGNAL_SQL, [...SIGNAL_COLS.map((k) => r[k] ?? null), stamp, stamp]));
  }
  const status: ScanStatus = {
    scan_date: scanDate, finished_at: stamp, universe: universe.length, scanned: scored.length,
    failed: failed.filter((s) => universe.includes(s)).length, candidates: sorted.length,
    logged: store ? fresh.length : 0, graded: changed.length, stress,
    seconds: Math.round((Date.now() - t0) / 1000),
    leaders: screenRows.filter((r) => r.leader).length, momentum: screenRows.filter((r) => r.momentum).length,
    themes: themes.themes.length, rules: RULES,
  };
  // Market caps ($M) and shares (thousands) of every stock the scan knows, for the Worker's screens.
  const caps: ScanMetaRow["caps"] = {};
  const scannedSet = new Set(universe);
  for (const [sym, x] of wide.meta) {
    if (x.market_cap == null || !(scannedSet.has(sym) || core.has(sym))) continue;
    caps[sym] = [Math.round(x.market_cap / 1e6), x.shares == null ? null : Math.round(x.shares / 1e3)];
  }
  if (store && !ONLY) {
    sql.push(...kv(SCAN_THEMES_KEY, themes));
    if (Object.keys(caps).length >= core.size * 0.9) sql.push(...kv(SCAN_META_KEY, { scan_date: scanDate, caps } satisfies ScanMetaRow));
  }
  if (!ONLY && JSON.stringify(industries) !== indBefore) {
    if (INDUSTRY_FILE) writeFileSync(INDUSTRY_FILE, JSON.stringify(industries));
    else sql.push(...kv(SCAN_INDUSTRY_KEY, industries));
  }
  if (store && !ONLY) sql.push(...kv(SCAN_STATUS_KEY, status));   // last: the page reads the rows by its date
  if (SQL_OUT) writeFileSync(SQL_OUT, sql.map((s) => s + ";").join("\n") + "\n");
  if (useD1 && !ONLY) await d1(sql);

  // 6) Report.
  const lines = [
    `Session ${session}, scan date ${scanDate}: ${scored.length}/${universe.length} scored (${failed.length} failed, ${behind} behind), ` +
      `${sorted.length} candidates, ${status.leaders} leaders, ${status.momentum} momentum, ${themes.themes.length} themes, ` +
      `${fresh.length} new scan signals, ${changed.length} graded, ${status.seconds}s` +
      (useD1 ? `; D1 ${d1Stats.requests} requests, ${d1Stats.rowsRead} rows read, ${d1Stats.rowsWritten} written` : "; dry run"),
    `Momentum breadth ${themes.breadth ?? "—"}% (${THEME_LOOKBACK} sessions ago ${themes.breadth_prev ?? "—"}%); ` +
      `industries known for ${Object.keys(industries.sym).length} symbols (${indFound} new); market caps for ${Object.keys(caps).length}`,
  ];
  if (failed.length) lines.push(`Failed: ${failed.slice(0, 30).join(" ")}${failed.length > 30 ? " …" : ""}`);
  if (errors.length) lines.push(`Scoring errors: ${errors.join("; ")}`);
  console.log(lines.join("\n"));
  const table = ["| Symbol | Setup | Buy | Stop | Risk | Score | Tags |", "|---|---|---|---|---|---|---|",
    ...sorted.map((c) => `| ${c.symbol} | ${c.label}${c.stress ? " (stress)" : ""} | ${c.entry_type === "close" ? "close " : "> "}${fmt(c.buy)} | ${fmt(c.stop)} | ${fmt(c.risk_pct, 1)}% | ${c.score} | ${c.tags.join(" ")} |`)];
  console.log(table.join("\n"));
  const themeTable = ["| Theme | Momentum names | Liquid | 10 sessions ago | Names |", "|---|---|---|---|---|",
    ...themes.themes.map((t) => `| ${t.industry} | ${t.count} | ${t.liquid} | ${t.prev ?? "—"} | ${t.names.join(" ")} |`)];
  console.log(themeTable.join("\n"));
  console.log(`Leaders: ${screenRows.filter((r) => r.leader).map((r) => r.symbol).join(" ")}`);
  for (const r of fresh) console.log(`logged ${r.symbol} ${r.setup} ${r.signal_date} ${r.entry_type} ${r.trigger} stop ${r.stop} → ${r.status}`);
  for (const r of changed) console.log(`graded ${r.symbol} ${r.setup} ${r.signal_date} → ${r.status} plan ${fmt(r.r_plan)} trend ${fmt(r.r_trend)}`);
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY,
      `### Market scan ${scanDate}\n\n${lines.join("\n\n")}\n\n${table.join("\n")}\n\n${themeTable.join("\n")}\n`);
  }
  if (!store) {
    throw new Error(`Only ${(coverage * 100).toFixed(0)}% of the universe had bars for ${session}; the scan was not stored (Yahoo throttling?)`);
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
