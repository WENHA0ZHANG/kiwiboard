import { readNewsCache, saveNewsCache } from "./db";
import { fetchStockStory } from "./yahoo";
import type { StockStory } from "./yahoo";

// ── The newest story on each stock of a list (News page) ─────────────────────
// One small Yahoo search per stock, shared by every list the stock is on.

const FRESH_MS = 60 * 60_000;
const NONE_MS = 10 * 60_000;   // "no story" can be a slip of Yahoo's: asked again sooner
const FETCHES = 25;   // per call: it may make 50 requests, six at a time

export type ListStory = { symbol: string } & Partial<StockStory>;

/**
 * A row per symbol, in the order asked; one without a story has only its
 * symbol. Stories fetched over an hour ago are sent as they are and fetched
 * again meanwhile. `pending` counts what a second call would bring.
 */
export async function newestStories(
  db: D1Database,
  symbols: string[],
  later: (work: Promise<unknown>) => void,
): Promise<{ rows: ListStory[]; pending: number }> {
  const now = Date.now();
  const keyOf = (symbol: string) => `newest:${symbol}`;
  const stored = await readNewsCache<[StockStory] | []>(db, symbols.map(keyOf))
    .catch(() => new Map<string, { at: number; payload: [StockStory] | [] }>());
  const refresh = async (list: string[]) => {
    const got = await Promise.allSettled(list.map(fetchStockStory));
    const fresh: Array<[string, [StockStory] | []]> = [];
    got.forEach((r, i) => {
      if (r.status !== "fulfilled") return;   // asked again next time
      const key = keyOf(list[i]);
      const payload: [StockStory] | [] = r.value ? [r.value] : stored.get(key)?.payload ?? [];   // the last story stays
      stored.set(key, { at: now, payload });
      fresh.push([key, payload]);
    });
    if (fresh.length < list.length) console.error(`list-news: ${list.length - fresh.length} of ${list.length} stocks failed`);
    await saveNewsCache(db, fresh).catch((e) => console.error("list-news: D1 write failed", e));
  };
  const missing = symbols.filter((s) => !stored.has(keyOf(s)));
  const old = symbols.filter((s) => {
    const x = stored.get(keyOf(s));
    return x && now - x.at > (x.payload.length ? FRESH_MS : NONE_MS);
  });
  if (missing.length) await refresh(missing.slice(0, FETCHES));
  else if (old.length) later(refresh(old.slice(0, FETCHES)));
  return {
    rows: symbols.map((symbol) => ({ symbol, ...stored.get(keyOf(symbol))?.payload[0] })),
    pending: Math.max(0, missing.length - FETCHES) + old.length,
  };
}
