import { readNewsCache, saveNewsCache } from "./db";
import { fetchGeneralNews } from "./finnhub";
import type { NormArticle } from "./finnhub";
import { fetchYahooNews } from "./yahoo";

// ── Market Headlines (News page) ─────────────────────────────────────────────
// Finnhub's general feed, kept for half an hour. When Finnhub doesn't answer,
// the last headlines stay up and it is asked again after the reply. Yahoo's,
// mostly stock tips, fill in only when there are none from the last hours,
// and only for a few minutes.

const COUNT = 8;
const FINNHUB = "market:headlines";
const YAHOO = "market:headlines:yahoo";
const MINUTE = 60_000;
const FRESH = 30 * MINUTE;
const YAHOO_FRESH = 5 * MINUTE;
const STILL_GOOD = 6 * 60 * MINUTE;
const PATIENCE = 2500;      // milliseconds; an answer usually takes 200
const ASK_AGAIN = 3000;

export async function marketHeadlines(
  db: D1Database,
  finnhubKey: string | undefined,
  later: (work: Promise<unknown>) => void,
): Promise<NormArticle[]> {
  const kept = await readNewsCache<NormArticle[]>(db, [FINNHUB, YAHOO])
    .catch(() => new Map<string, { at: number; payload: NormArticle[] }>());
  const within = (key: string, ms: number): NormArticle[] | null => {
    const x = kept.get(key);
    return x?.payload.length && Date.now() - x.at < ms ? x.payload : null;
  };
  const keep = async (key: string, articles: NormArticle[]) => {
    if (articles.length) await saveNewsCache(db, [[key, articles]]).catch((e) => console.error("market-news: D1 write failed", e));
  };

  const fresh = within(FINNHUB, FRESH);
  if (fresh) return fresh;
  if (finnhubKey) {
    const ask = (timeout: number) => fetchGeneralNews("general", finnhubKey, COUNT, timeout);
    const articles = await ask(PATIENCE);
    if (articles.length) { later(keep(FINNHUB, articles)); return articles; }
    console.error("market-news: no answer from Finnhub");
    later(new Promise((r) => setTimeout(r, ASK_AGAIN)).then(() => ask(15_000)).then((list) => keep(FINNHUB, list)));
    const last = within(FINNHUB, STILL_GOOD);
    if (last) return last;
  }
  const filled = within(YAHOO, YAHOO_FRESH);
  if (filled) return filled;
  const articles = await yahooHeadlines();
  later(keep(YAHOO, articles));
  return articles.length ? articles : within(FINNHUB, Infinity) ?? [];
}

/** The newest of a few broad searches. */
async function yahooHeadlines(): Promise<NormArticle[]> {
  const found = await Promise.all([
    fetchYahooNews("S&P 500", 8), fetchYahooNews("Nasdaq", 8), fetchYahooNews("Dow Jones", 6), fetchYahooNews("Federal Reserve", 6),
  ]);
  const byTitle = new Map<string, NormArticle>();
  for (const a of found.flat()) if (!byTitle.has(a.title.toLowerCase())) byTitle.set(a.title.toLowerCase(), a);
  return [...byTitle.values()].sort((a, b) => b.ts - a.ts).slice(0, COUNT);
}
