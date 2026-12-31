import type { D1Database } from "@cloudflare/workers-types";
import type { Observation } from "./types";

export async function getLatestObservations(
  db: D1Database,
): Promise<Record<string, Observation>> {
  // D1 bills every row a query reads. The old `GROUP BY indicator_id` read
  // the whole table (thousands of rows) on every call, which pushed the
  // free plan past its 5M rows/day on 2026-11-26. This walks the distinct
  // indicator ids through the (indicator_id, as_of) primary key instead:
  // a few index seeks per indicator, same rows out.
  const rows = await db
    .prepare(
      `WITH RECURSIVE ids(id) AS (
         SELECT MIN(indicator_id) FROM observations
         UNION ALL
         SELECT (SELECT MIN(indicator_id) FROM observations WHERE indicator_id > ids.id)
         FROM ids WHERE ids.id IS NOT NULL
       )
       SELECT o.*
       FROM ids
       JOIN observations o
         ON o.indicator_id = ids.id
        AND o.as_of = (SELECT MAX(as_of) FROM observations WHERE indicator_id = ids.id)`,
    )
    .all<Observation>();

  const out: Record<string, Observation> = {};
  for (const r of rows.results) {
    out[r.indicator_id] = r;
  }
  return out;
}

export async function getRecentObservations(
  db: D1Database,
  indicatorId: string,
  days: number,
): Promise<Observation[]> {
  const cutoff = new Date(Date.now() - days * 86400 * 1000)
    .toISOString()
    .slice(0, 10);
  const rows = await db
    .prepare(
      `SELECT * FROM observations
       WHERE indicator_id = ? AND as_of >= ?
       ORDER BY as_of ASC`,
    )
    .bind(indicatorId, cutoff)
    .all<Observation>();
  return rows.results;
}

/**
 * Recent history for several indicators in one query, oldest first per id.
 * Uses the (indicator_id, as_of) primary key, so D1 reads only the rows
 * returned (about 300 for the regime v2 inputs over 120 days).
 */
export async function getSeriesSince(
  db: D1Database,
  ids: readonly string[],
  days: number,
): Promise<Record<string, Array<{ as_of: string; value: number; unit: string }>>> {
  const out: Record<string, Array<{ as_of: string; value: number; unit: string }>> = {};
  if (!ids.length) return out;
  const cutoff = new Date(Date.now() - days * 86400 * 1000).toISOString().slice(0, 10);
  const rows = await db
    .prepare(
      `SELECT indicator_id, as_of, value, unit FROM observations
       WHERE indicator_id IN (${ids.map(() => "?").join(",")}) AND as_of >= ?
       ORDER BY indicator_id, as_of`,
    )
    .bind(...ids, cutoff)
    .all<{ indicator_id: string; as_of: string; value: number; unit: string }>();
  for (const r of rows.results) (out[r.indicator_id] ??= []).push({ as_of: r.as_of, value: r.value, unit: r.unit });
  return out;
}

export async function upsertObservations(
  db: D1Database,
  observations: Observation[],
): Promise<void> {
  if (!observations.length) return;
  const now = new Date().toISOString().replace("T", " ").slice(0, 19) + "Z";
  const stmts = observations.map((o) =>
    db
      .prepare(
        `INSERT INTO observations (indicator_id, as_of, value, unit, source, meta_json, inserted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(indicator_id, as_of)
         DO UPDATE SET
           value=excluded.value,
           unit=excluded.unit,
           source=excluded.source,
           meta_json=excluded.meta_json,
           inserted_at=excluded.inserted_at`,
      )
      .bind(
        o.indicator_id,
        o.as_of,
        o.value,
        o.unit,
        o.source,
        o.meta_json ?? null,
        now,
      ),
  );
  await db.batch(stmts);
}

/**
 * Normalize a SQLite-style timestamp string into a strict UTC ISO 8601
 * string (e.g. `"2026-04-30T06:00:00Z"`). SQLite's `datetime('now')`
 * returns `"YYYY-MM-DD HH:MM:SS"` without a `Z`, which several browser
 * `Date()` parsers interpret as *local* time — that's the root cause of
 * the dashboard's "Last Updated" timestamp appearing to jump by the
 * client's TZ offset (e.g. 8h in SGT).
 */
function _normalizeUtcTs(s: string | null | undefined): string | null {
  if (!s) return null;
  let t = String(s).trim();
  if (!t) return null;
  if (t.endsWith("Z") || t.endsWith("z")) t = t.slice(0, -1);
  t = t.replace(" ", "T");
  // Must look like YYYY-MM-DDTHH:MM:SS at minimum.
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(t)) return null;
  return t + "Z";
}

export async function getLastUpdateTime(db: D1Database): Promise<string | null> {
  // The "last update" surfaced to the UI is the most recent of:
  //   • any indicator observation insert, or
  //   • the cron heartbeat (see setLastCronRun below — written on every
  //     scheduled run so the timestamp keeps moving even when no source
  //     produced new data on that run).
  // One index seek with idx_observations_inserted_at (schema.sql); without
  // that index this reads the whole table.
  const obs = await db
    .prepare(`SELECT MAX(inserted_at) AS t FROM observations`)
    .first<{ t: string | null }>();
  const heartbeat = await db
    .prepare(`SELECT value AS t FROM kv_store WHERE key = 'last_cron_run'`)
    .first<{ t: string | null }>();
  const candidates = [
    _normalizeUtcTs(obs?.t),
    _normalizeUtcTs(heartbeat?.t),
  ].filter((s): s is string => !!s);
  if (!candidates.length) return null;
  // Pick the latest by actual instant, not lex compare.
  candidates.sort((a, b) => Date.parse(a) - Date.parse(b));
  return candidates[candidates.length - 1];
}

export async function setLastCronRun(db: D1Database): Promise<void> {
  // Stored as strict UTC ISO 8601 with Z, so getLastUpdateTime can hand
  // it to the browser as a Date string that's parsed unambiguously.
  const now = new Date().toISOString();
  await db
    .prepare(
      `INSERT INTO kv_store (key, value, updated_at)
       VALUES ('last_cron_run', ?, datetime('now'))
       ON CONFLICT(key) DO UPDATE SET
         value = excluded.value,
         updated_at = excluded.updated_at`,
    )
    .bind(now)
    .run();
}

export async function getMarketOverviewRows(
  db: D1Database,
  symbols?: string[],
): Promise<Record<string, unknown>[]> {
  if (symbols && symbols.length > 0) {
    const placeholders = symbols.map(() => "?").join(",");
    const rows = await db
      .prepare(
        `SELECT symbol, name, as_of, close, chg_1w_pct, chg_1m_pct, chg_3m_pct, chg_1y_pct, source_url, updated_at
         FROM market_overview WHERE lower(symbol) IN (${placeholders})`,
      )
      .bind(...symbols.map((s) => s.toLowerCase()))
      .all<Record<string, unknown>>();
    return rows.results;
  }
  const rows = await db
    .prepare(
      `SELECT symbol, name, as_of, close, chg_1w_pct, chg_1m_pct, chg_3m_pct, chg_1y_pct, source_url
       FROM market_overview ORDER BY symbol`,
    )
    .all<Record<string, unknown>>();
  return rows.results;
}

// Yahoo sometimes drops its newest daily bar for a few hours and serves the
// day before again; that must not overwrite the newer row stored earlier. A
// stored row nothing has replaced for this long is taken over regardless, so a
// bad date can't stick.
const MARKET_ROW_HOLD_DAYS = 5;

/** False if `row` is from an earlier day than the stored one, as in the upsert below. */
export function replacesMarketRow(row: Record<string, unknown>, stored?: Record<string, unknown>): boolean {
  if (!stored || String(row.as_of) >= String(stored.as_of)) return true;
  const written = Date.parse(String(stored.updated_at ?? "").replace(" ", "T"));
  return !(Date.now() - written < MARKET_ROW_HOLD_DAYS * 86400_000);
}

export async function upsertMarketOverviewRows(
  db: D1Database,
  rows: Record<string, unknown>[],
): Promise<void> {
  if (!rows.length) return;
  const stamp = (ms: number) => new Date(ms).toISOString().replace("T", " ").slice(0, 19) + "Z";
  const now = stamp(Date.now());
  const heldSince = stamp(Date.now() - MARKET_ROW_HOLD_DAYS * 86400_000);
  const stmts = rows.map((r) =>
    db
      .prepare(
        `INSERT INTO market_overview
           (symbol, name, as_of, close, chg_1w_pct, chg_1m_pct, chg_3m_pct, chg_1y_pct, source_url, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(symbol) DO UPDATE SET
           name=excluded.name, as_of=excluded.as_of, close=excluded.close,
           chg_1w_pct=excluded.chg_1w_pct, chg_1m_pct=excluded.chg_1m_pct,
           chg_3m_pct=excluded.chg_3m_pct, chg_1y_pct=excluded.chg_1y_pct,
           source_url=excluded.source_url, updated_at=excluded.updated_at
         WHERE excluded.as_of >= market_overview.as_of OR market_overview.updated_at < ?`,
      )
      .bind(
        r.symbol, r.name, r.as_of, r.close,
        r.chg_1w_pct ?? null, r.chg_1m_pct ?? null,
        r.chg_3m_pct ?? null, r.chg_1y_pct ?? null,
        r.source_url ?? null, now, heldSince,
      ),
  );
  await db.batch(stmts);
}

export async function getNewsCacheEntry(
  db: D1Database,
  cacheKey: string,
  asOf: string,
  maxAgeSeconds = 86400,
): Promise<unknown[] | null> {
  const row = await db
    .prepare(`SELECT payload_json, fetched_at FROM news_cache WHERE cache_key=? AND as_of=?`)
    .bind(cacheKey, asOf)
    .first<{ payload_json: string; fetched_at: string }>();
  if (!row) return null;
  const age = (Date.now() - new Date(row.fetched_at).getTime()) / 1000;
  if (age > maxAgeSeconds) return null;
  try {
    return JSON.parse(row.payload_json) as unknown[];
  } catch {
    return null;
  }
}

/** Payloads kept under as_of "latest" (one row a key, overwritten), with when they were fetched. */
export async function readNewsCache<T>(db: D1Database, keys: string[]): Promise<Map<string, { at: number; payload: T }>> {
  const out = new Map<string, { at: number; payload: T }>();
  if (!keys.length) return out;
  const { results } = await db
    .prepare(`SELECT cache_key, payload_json, fetched_at FROM news_cache WHERE as_of='latest' AND cache_key IN (${keys.map(() => "?").join(",")})`)
    .bind(...keys)
    .all<{ cache_key: string; payload_json: string; fetched_at: string }>();
  for (const r of results) {
    try { out.set(r.cache_key, { at: Date.parse(r.fetched_at), payload: JSON.parse(r.payload_json) as T }); } catch { /* fetched again */ }
  }
  return out;
}

/** Stores payloads under as_of "latest", all in one round trip. */
export async function saveNewsCache(db: D1Database, entries: Array<[key: string, payload: unknown]>): Promise<void> {
  if (!entries.length) return;
  const now = new Date().toISOString();
  const put = db.prepare(
    `INSERT INTO news_cache (cache_key, as_of, payload_json, fetched_at) VALUES (?, 'latest', ?, ?)
     ON CONFLICT(cache_key, as_of) DO UPDATE SET payload_json=excluded.payload_json, fetched_at=excluded.fetched_at`,
  );
  await db.batch(entries.map(([key, payload]) => put.bind(key, JSON.stringify(payload), now)));
}

export async function upsertNewsCache(
  db: D1Database,
  cacheKey: string,
  asOf: string,
  payload: unknown[],
): Promise<void> {
  const now = new Date().toISOString();
  await db
    .prepare(
      `INSERT INTO news_cache (cache_key, as_of, payload_json, fetched_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(cache_key, as_of) DO UPDATE SET
         payload_json=excluded.payload_json, fetched_at=excluded.fetched_at`,
    )
    .bind(cacheKey, asOf, JSON.stringify(payload), now)
    .run();
}

// ── Watchlist (page 05) ──────────────────────────────────────────────────────

export interface WatchlistRow {
  symbol: string;
  name: string | null;
  note: string | null;
  added_at: string;
}

export async function getWatchlist(db: D1Database): Promise<WatchlistRow[]> {
  // Manual drag order (sort_order) takes precedence; rows without a saved
  // position fall back to insertion order.
  const rows = await db
    .prepare(
      `SELECT symbol, name, note, added_at FROM watchlist
       ORDER BY (sort_order IS NULL), sort_order ASC, added_at ASC`,
    )
    .all<WatchlistRow>();
  return rows.results;
}

export async function reorderWatchlist(db: D1Database, symbols: string[]): Promise<void> {
  if (!symbols.length) return;
  const stmts = symbols.map((sym, i) =>
    db.prepare(`UPDATE watchlist SET sort_order = ? WHERE symbol = ?`).bind(i, sym),
  );
  await db.batch(stmts);
}

export async function addWatchlistSymbol(
  db: D1Database,
  symbol: string,
  name: string | null,
  note: string | null,
): Promise<void> {
  const now = new Date().toISOString();
  // A new one goes to the top of the list.
  await db
    .prepare(
      `INSERT INTO watchlist (symbol, name, note, added_at, sort_order)
       VALUES (?, ?, ?, ?, (SELECT COALESCE(MIN(sort_order), 1) - 1 FROM watchlist))
       ON CONFLICT(symbol) DO UPDATE SET
         name = COALESCE(excluded.name, watchlist.name),
         note = COALESCE(excluded.note, watchlist.note)`,
    )
    .bind(symbol, name, note, now)
    .run();
}

export async function removeWatchlistSymbol(db: D1Database, symbol: string): Promise<void> {
  await db.batch([
    db.prepare(`DELETE FROM watchlist WHERE symbol = ?`).bind(symbol),
    db.prepare(`DELETE FROM watchlist_metrics WHERE symbol = ?`).bind(symbol),
  ]);
}

export async function getWatchlistMetrics(
  db: D1Database,
  maxAgeSeconds = 86400,
): Promise<{ map: Record<string, unknown>; freshest: number }> {
  const rows = await db
    .prepare(`SELECT symbol, payload_json, computed_at FROM watchlist_metrics`)
    .all<{ symbol: string; payload_json: string; computed_at: string }>();
  const map: Record<string, unknown> = {};
  let freshest = 0;
  for (const r of rows.results) {
    const age = (Date.now() - new Date(r.computed_at).getTime()) / 1000;
    if (age > maxAgeSeconds) continue;
    try {
      map[r.symbol] = JSON.parse(r.payload_json);
      const t = new Date(r.computed_at).getTime();
      if (t > freshest) freshest = t;
    } catch { /* skip */ }
  }
  return { map, freshest };
}

// Cached metrics for just these symbols, plus each entry's age so callers can
// show slightly old numbers while re-scoring them. D1 allows at most 100 bound
// parameters per statement, hence the chunking.
export async function getWatchlistMetricsFor(
  db: D1Database,
  symbols: string[],
  maxAgeSeconds = 86400,
): Promise<{ map: Record<string, unknown>; ageSec: Record<string, number>; freshest: number }> {
  const map: Record<string, unknown> = {};
  const ageSec: Record<string, number> = {};
  let freshest = 0;
  for (let i = 0; i < symbols.length; i += 90) {
    const chunk = symbols.slice(i, i + 90);
    const rows = await db
      .prepare(
        `SELECT symbol, payload_json, computed_at FROM watchlist_metrics
         WHERE symbol IN (${chunk.map(() => "?").join(",")})`,
      )
      .bind(...chunk)
      .all<{ symbol: string; payload_json: string; computed_at: string }>();
    for (const r of rows.results) {
      const t = new Date(r.computed_at).getTime();
      const age = (Date.now() - t) / 1000;
      if (age > maxAgeSeconds) continue;
      try {
        map[r.symbol] = JSON.parse(r.payload_json);
        ageSec[r.symbol] = age;
        if (t > freshest) freshest = t;
      } catch { /* skip */ }
    }
  }
  return { map, ageSec, freshest };
}

/** Seconds since each symbol's metrics were computed (missing = never). */
export async function getWatchlistMetricAges(
  db: D1Database,
  symbols: string[],
): Promise<Record<string, number>> {
  const ages: Record<string, number> = {};
  for (let i = 0; i < symbols.length; i += 90) {
    const chunk = symbols.slice(i, i + 90);
    const rows = await db
      .prepare(`SELECT symbol, computed_at FROM watchlist_metrics WHERE symbol IN (${chunk.map(() => "?").join(",")})`)
      .bind(...chunk)
      .all<{ symbol: string; computed_at: string }>();
    for (const r of rows.results) {
      const t = new Date(r.computed_at).getTime();
      if (Number.isFinite(t)) ages[r.symbol] = (Date.now() - t) / 1000;
    }
  }
  return ages;
}

export async function upsertWatchlistMetrics(
  db: D1Database,
  metrics: Array<{ symbol: string; focus_score: number; payload: unknown }>,
): Promise<void> {
  if (!metrics.length) return;
  const now = new Date().toISOString();
  const stmts = metrics.map((m) =>
    db
      .prepare(
        `INSERT INTO watchlist_metrics (symbol, payload_json, focus_score, computed_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(symbol) DO UPDATE SET
           payload_json=excluded.payload_json,
           focus_score=excluded.focus_score,
           computed_at=excluded.computed_at`,
      )
      .bind(m.symbol, JSON.stringify(m.payload), m.focus_score, now),
  );
  await db.batch(stmts);
}
