import { findNamed, notLatin } from "./local-names";
import { WORLD_INDICES } from "./world";
import { fetchDayQuotes, fetchYahooQuote } from "./yahoo";

// ── Ticker / company-name lookup for the "add" boxes ───────────────────────
// People type "google" or "apple" as often as "GOOG". Yahoo Finance's public
// search endpoint maps both to listings. Three kinds of lookup:
//   stocks — stocks and ETFs, US listings (no ".XX" exchange suffix) first;
//   assets — crypto priced in US dollars (ETH-USD) and futures (GC=F), for
//            the Futures & Crypto table;
//   all    — both, and indexes (^GSPC), for the search box in the header.
// It doesn't know names in Chinese, Korean or Japanese, nor codes like
// "SPX500": those are looked up in our own table (local-names.ts).
// Results are kept in memory per isolate: the Cache API is a no-op on
// workers.dev, where previews run.

export type SymbolKind = "stocks" | "assets" | "all";

export interface SymbolMatch {
  symbol: string;
  name: string;
  exchange: string;          // e.g. "NASDAQ"; else "Crypto", "Futures" or "Index"
  type: "EQUITY" | "ETF" | "CRYPTOCURRENCY" | "FUTURE" | "INDEX";
}

export const TICKER_RE = /^[A-Z0-9][A-Z0-9.-]{0,9}$/;
export const ASSET_RE = /^[A-Z0-9]{1,10}(?:-USD|=F)$/;
const INDEX_RE = /^\^?[A-Z0-9][A-Z0-9.-]{0,13}$/;

// The site's own names for the indexes it follows ("DAX", not "DAX P").
const INDEX_NAMES = new Map(WORLD_INDICES.map((m) => [m.yahoo, m.name]));

const KIND_TYPES: Record<SymbolKind, Set<string>> = {
  stocks: new Set(["EQUITY", "ETF"]),
  assets: new Set(["CRYPTOCURRENCY", "FUTURE"]),
  all: new Set(["EQUITY", "ETF", "CRYPTOCURRENCY", "FUTURE", "INDEX"]),
};

const TYPE_LABEL: Record<string, string> = { CRYPTOCURRENCY: "Crypto", FUTURE: "Futures", INDEX: "Index" };

// "Gold Dec 26" → "Gold", "Micro Gold Futures,Dec-2026" → "Micro Gold",
// "Ethereum USD" → "Ethereum": the contract month and the quote currency
// only add noise next to a symbol that already says it.
export function cleanAssetName(name: string, type: string): string {
  const n = type === "CRYPTOCURRENCY"
    ? name.replace(/\s+USD$/i, "")
    : name.replace(/,\s*[A-Z][a-z]{2}(?:-\d{0,4})?$/, "")
        .replace(/\s+[A-Z][a-z]{2}\s+\d{2}$/, "")
        .replace(/\s+Futures?$/i, "");
  return n.trim() || name.trim();
}

// Short label for the Futures & Crypto table: ETH-USD → ETH, CL=F → CL.
export function assetLabel(symbol: string): string {
  return symbol.toUpperCase().replace(/-USD$/, "").replace(/=F$/, "");
}
const HIT_TTL_MS = 24 * 3600 * 1000;
const MISS_TTL_MS = 60 * 1000;       // Yahoo sometimes answers a burst with nothing
const MAX_ENTRIES = 500;
const memo = new Map<string, { at: number; ttl: number; value: SymbolMatch[] }>();

// The text as Yahoo knows it: "ＮＶＤＡ" from a Japanese or Chinese keyboard is
// NVDA, "Telefónica" has no accent there, and the share class "BRK.B" is BRK-B.
const asYahoo = (text: string) => text.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").trim()
  .replace(/^([A-Za-z]{1,5})[./]([ABCabc])$/, "$1-$2");

interface YahooSearchQuote {
  symbol?: string; shortname?: string; longname?: string;
  exchange?: string; exchDisp?: string; quoteType?: string;
}

/**
 * What a ticker, a company name or a code can mean, the likeliest first.
 * Returns null only when Yahoo could not be reached at all.
 */
export async function searchSymbols(
  typed: string,
  limit = 8,
  kind: SymbolKind = "stocks",
): Promise<SymbolMatch[] | null> {
  if (!typed.trim()) return [];
  const allowed = KIND_TYPES[kind];
  const ours = findNamed(typed).map((x) => x.match).filter((m) => allowed.has(m.type));
  if (notLatin(typed)) return ours.slice(0, limit);
  const query = asYahoo(typed);
  const key = `${kind}:${query.toLowerCase()}`;
  const cached = memo.get(key);
  if (cached && Date.now() - cached.at < cached.ttl) return cached.value;

  let answered = false;
  let quotes: YahooSearchQuote[] = [];
  // Retry on the second host when the first fails or comes back empty.
  for (const host of ["query1.finance.yahoo.com", "query2.finance.yahoo.com"]) {
    const url = new URL(`https://${host}/v1/finance/search`);
    url.searchParams.set("q", query);
    url.searchParams.set("quotesCount", "15");
    url.searchParams.set("newsCount", "0");
    url.searchParams.set("listsCount", "0");
    url.searchParams.set("enableFuzzyQuery", "false");
    try {
      const resp = await fetch(url.toString(), {
        headers: { "User-Agent": "Mozilla/5.0", Accept: "application/json" },
        signal: AbortSignal.timeout(6000),
      });
      if (resp.status === 400) answered = true;   // a text it can't search
      if (!resp.ok) continue;
      const data = await resp.json() as { quotes?: YahooSearchQuote[] };
      answered = true;
      quotes = data?.quotes ?? [];
      if (quotes.length) break;
    } catch { /* try the next host */ }
  }
  if (!answered) return ours.length ? ours : null;

  const out: SymbolMatch[] = [];
  const seen = new Set<string>();
  for (const q of quotes) {
    const symbol = String(q.symbol ?? "").trim().toUpperCase();
    const type = String(q.quoteType ?? "").toUpperCase();
    const isAsset = type === "CRYPTOCURRENCY" || type === "FUTURE";
    const symbolRe = isAsset ? ASSET_RE : type === "INDEX" ? INDEX_RE : TICKER_RE;
    if (!symbol || seen.has(symbol) || !allowed.has(type) || !symbolRe.test(symbol)) continue;
    if (symbol === "^SPX") continue;   // the S&P 500 a second time (^GSPC)
    const name = String(q.longname || q.shortname || symbol).trim();
    // Futures on one stock ("Apple Inc Single Stock") only repeat the stock.
    if (kind === "all" && type === "FUTURE" && /\bstock\b/i.test(name)) continue;
    seen.add(symbol);
    out.push({
      symbol,
      name: isAsset ? cleanAssetName(name, type) : INDEX_NAMES.get(symbol) ?? name,
      exchange: TYPE_LABEL[type] ?? String(q.exchDisp || q.exchange || "").trim(),
      type: type as SymbolMatch["type"],
    });
  }
  // US listings first, then futures the text doesn't name in full ("gold" is
  // GC=F, "micro" isn't Micro Gold), then listings abroad; otherwise keep
  // Yahoo's relevance order (the sort is stable).
  if (kind !== "assets") {
    const text = query.toLowerCase();
    const named = (m: SymbolMatch) => [m.name, assetLabel(m.symbol)].some((v) => v.toLowerCase() === text);
    const place = (m: SymbolMatch) =>
      m.type === "INDEX" ? 0 : m.symbol.includes(".") ? 2 : m.type === "FUTURE" && !named(m) ? 1 : 0;
    out.sort((a, b) => place(a) - place(b));
  }
  const value = [...ours, ...out.filter((m) => !ours.some((o) => o.symbol === m.symbol))].slice(0, limit);

  if (memo.size >= MAX_ENTRIES) memo.delete(memo.keys().next().value as string);
  memo.set(key, { at: Date.now(), ttl: value.length ? HIT_TTL_MS : MISS_TTL_MS, value });
  return value;
}

// "apple" → "Apple Inc.", "coca cola" → "The Coca-Cola Company": the query is
// the start of the name and ends on a word boundary ("micro" ≠ "Microsoft").
function nameStartsWith(name: string, query: string): boolean {
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().replace(/^the /, "");
  const n = norm(name);
  const q = norm(query);
  return q.length >= 3 && (n === q || n.startsWith(q + " "));
}

// A ticker the search didn't list (new listings, odd share classes) still
// counts when Yahoo has prices for it.
async function hasPrices(symbol: string): Promise<boolean> {
  try { return Boolean(await fetchYahooQuote(symbol)); } catch { return false; }
}

/** The one listing a symbol means, or null if Yahoo doesn't know it. */
export async function verifySymbol(symbol: string): Promise<SymbolMatch | null> {
  const sym = symbol.trim().toUpperCase();
  if (!TICKER_RE.test(sym)) return null;
  const listed = (await searchSymbols(sym))?.find((r) => r.symbol === sym);
  if (listed) return listed;
  return (await hasPrices(sym)) ? { symbol: sym, name: sym, exchange: "", type: "EQUITY" } : null;
}

/**
 * Which of these are stocks or ETFs, and their names: for a watchlist read
 * from a file. One request per 19; null when one of them failed.
 */
export async function checkSymbols(symbols: string[]): Promise<Array<{ asked: string; symbol: string; name: string }> | null> {
  // Share classes are usually written "BRK.B"; Yahoo's symbol is "BRK-B".
  const meant = symbols.map((asked) => ({ asked, symbol: asked.replace(/^([A-Z]{1,6})\.([ABC])$/, "$1-$2") }));
  const batches: string[][] = [];
  for (let i = 0; i < meant.length; i += 19) batches.push(meant.slice(i, i + 19).map((m) => m.symbol));
  // Yahoo leaves out what it doesn't know. SPY in each request tells that
  // from a request that failed.
  const answers = await Promise.all(batches.map((b) => fetchDayQuotes([...new Set([...b, "SPY"])])));
  if (answers.some((a) => !a.has("SPY"))) return null;
  const known = new Map(answers.flatMap((a) => [...a]));
  return meant.flatMap(({ asked, symbol }) => {
    const q = known.get(symbol);
    return q && KIND_TYPES.stocks.has(q.type) ? [{ asked, symbol, name: q.name }] : [];
  });
}

/**
 * What a typed text clearly means, if anything: an exact ticker ("nvda"), or
 * a company name that one US listing starts with ("apple" → AAPL). When the
 * two disagree ("ford": FORD is Forward Industries, Ford Motor is F) or the
 * name only loosely matches ("google" → Alphabet), the caller lets the user
 * pick from the list instead.
 */
export async function resolveSymbol(
  typed: string,
  results: SymbolMatch[] | null,
  kind: SymbolKind = "stocks",
): Promise<{ match: SymbolMatch; how: "symbol" | "name" } | null> {
  const ours = findNamed(typed).filter((x) => x.exact && KIND_TYPES[kind].has(x.match.type));
  if (ours.length === 1) return { match: ours[0].match, how: "name" };
  if (ours.length || notLatin(typed)) return null;
  const query = asYahoo(typed);
  if (kind === "assets") return resolveAsset(query, results);
  const upper = query.toUpperCase();
  const list = results ?? [];
  let bySymbol: SymbolMatch | null = list.find((r) => r.symbol === upper) ?? null;
  if (!bySymbol && TICKER_RE.test(upper) && (await hasPrices(upper))) {
    bySymbol = { symbol: upper, name: upper, exchange: "", type: "EQUITY" };
  }
  const top = list.find((r) => !r.symbol.includes("."));
  const byName = top && nameStartsWith(top.name, query) ? top : null;
  if (bySymbol && byName && bySymbol.symbol !== byName.symbol) return null;
  if (bySymbol) return { match: bySymbol, how: "symbol" };
  if (byName) return { match: byName, how: "name" };
  return null;
}

// Crypto / futures: "ETH-USD" or "GC=F" typed in full, a bare code ("eth"
// → ETH-USD, spot before the ETH=F future; "cl" → CL=F), or a name the top
// result starts with ("gold" → GC=F, "bitcoin" → BTC-USD).
function resolveAsset(
  query: string,
  results: SymbolMatch[] | null,
): { match: SymbolMatch; how: "symbol" | "name" } | null {
  const upper = query.trim().toUpperCase().replace(/\s+/g, "");
  const list = results ?? [];
  const find = (sym: string) => list.find((r) => r.symbol === sym) ?? null;
  const bySymbol = find(upper) ?? find(`${upper}-USD`) ?? find(`${upper}=F`);
  const top = list[0];
  const byName = top && nameStartsWith(top.name, query) ? top : null;
  if (bySymbol && byName && bySymbol.symbol !== byName.symbol) return null;
  if (bySymbol) return { match: bySymbol, how: "symbol" };
  if (byName) return { match: byName, how: "name" };
  return null;
}
