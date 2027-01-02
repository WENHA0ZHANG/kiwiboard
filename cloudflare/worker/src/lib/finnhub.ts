/** Raw Finnhub response shape */
interface FinnhubRawArticle {
  headline?: string;
  title?: string;
  summary?: string;
  url?: string;
  datetime?: number;
  date?: number;
  source?: string;
  image?: string;
}

/** Normalised shape expected by the front-end */
export interface NormArticle {
  title: string;
  url: string;
  source: string;
  summary: string;
  datetime: string;
  ts: number;
}

function normalizeArticle(raw: FinnhubRawArticle): NormArticle | null {
  const title = (raw.headline ?? raw.title ?? "").trim();
  if (!title) return null;
  const ts = Number(raw.datetime ?? raw.date ?? 0) || 0;
  let iso = "";
  if (ts > 0) {
    try { iso = new Date(ts * 1000).toISOString(); } catch { /* noop */ }
  }
  return {
    title,
    url: (raw.url ?? "").trim(),
    source: (raw.source ?? "").trim(),
    summary: (raw.summary ?? "").trim().slice(0, 400),
    datetime: iso,
    ts,
  };
}

const normalizeArticles = (raw: FinnhubRawArticle[]): NormArticle[] =>
  raw.map(normalizeArticle).filter((a): a is NormArticle => a !== null);

/** A stock's stories between two days, newest first (Finnhub sends 250 at most); null when it doesn't answer. */
export async function fetchCompanyNews(
  symbol: string,
  from: string,
  to: string,
  finnhubKey: string,
): Promise<NormArticle[] | null> {
  const url = new URL("https://finnhub.io/api/v1/company-news");
  url.searchParams.set("symbol", symbol);
  url.searchParams.set("from", from);
  url.searchParams.set("to", to);
  url.searchParams.set("token", finnhubKey);

  try {
    const resp = await fetch(url.toString(), {
      headers: { "User-Agent": "Mozilla/5.0" },
      signal: AbortSignal.timeout(8000),
    });
    if (!resp.ok) return null;
    const data = await resp.json() as FinnhubRawArticle[];
    return Array.isArray(data) ? normalizeArticles(data) : null;
  } catch {
    return null;
  }
}

/** Words of a headline about markets or the economy. */
const MARKET_WORDS = new RegExp("\\b(" + [
  "stocks?", "shares?", "equit(y|ies)", "wall street", "s&p", "nasdaq", "dow", "futures", "bourses?", "stock market",
  "markets wrap", "sell-?offs?", "bull market", "bear market", "etfs?", "hedge funds?",
  "fed", "fomc", "federal reserve", "ecb", "boj", "bank of (england|japan|canada)", "central banks?", "pboc",
  "interest rates?", "rate (cut|hike|rise|outlook|decision)s?", "basis points", "inflation", "cpi", "pce", "ppi",
  "payrolls?", "jobless", "unemployment", "jobs report", "gdp", "growth outlook", "recession", "economy", "economic",
  "retail sales", "home sales", "housing starts", "consumer confidence", "pmi", "tariffs?", "trade (deal|truce|war|talks)",
  "treasur(y|ies)", "yields?", "bonds?", "dollar", "yen", "yuan", "euro", "sterling", "currenc(y|ies)",
  "oil", "crude", "brent", "opec", "natural gas", "gas prices", "fuel prices", "gold(?! medal)", "silver(?! medal)", "copper",
  "bitcoin", "crypto", "ether(eum)?", "stablecoins?", "earnings", "profits?", "revenue", "(sales|full-year) (forecast|outlook|guidance)",
  "dividends?", "buybacks?", "ipo", "merger", "acqui(re|res|red|sition)", "takeover", "buyout",
  "valuation", "chips?", "chipmakers?", "semiconductors?", "nvidia", "bankruptcy", "layoffs",
].join("|") + ")\\b", "i");

/**
 * The newest stories about markets. The general feed is mostly world news, so
 * the others only fill the places left when there are too few.
 */
export function marketStories(all: NormArticle[], limit: number): NormArticle[] {
  const newest = (list: NormArticle[]) => list.sort((a, b) => b.ts - a.ts);
  const about = newest(all.filter((a) => MARKET_WORDS.test(a.title)));
  const others = newest(all.filter((a) => !about.includes(a)));
  return newest([...about, ...others].slice(0, limit));
}

/** Empty when Finnhub doesn't answer within `timeout` milliseconds. */
export async function fetchGeneralNews(
  category: string,
  finnhubKey: string,
  limit: number,
  timeout: number,
): Promise<NormArticle[]> {
  const url = new URL("https://finnhub.io/api/v1/news");
  url.searchParams.set("category", category);
  url.searchParams.set("token", finnhubKey);

  try {
    const resp = await fetch(url.toString(), {
      headers: { "User-Agent": "Mozilla/5.0" },
      signal: AbortSignal.timeout(timeout),
    });
    if (!resp.ok) return [];
    const data = await resp.json() as FinnhubRawArticle[];
    return Array.isArray(data) ? marketStories(normalizeArticles(data), limit) : [];
  } catch {
    return [];
  }
}

const INDEX_NEWS_PROXY: Record<string, string> = {
  "^GSPC": "SPY",
  "^DJI":  "DIA",
  "^IXIC": "QQQ",
  "^NDX":  "QQQ",
};

export function newsTickerForYahooSymbol(yahooSymbol: string): string | null {
  const s = yahooSymbol.toUpperCase();
  if (INDEX_NEWS_PROXY[s]) return INDEX_NEWS_PROXY[s];
  if (/^[A-Z]{1,5}-[A-Z]$/.test(s)) return s.replace("-", ".");   // BRK-B is BRK.B there
  if (/[\^=\-]/.test(s) || s.includes("USD")) return null;
  if (/^[A-Z0-9-]+$/.test(s)) return s;
  return null;
}
