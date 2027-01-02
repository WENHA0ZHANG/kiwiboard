import { queueAlerts } from "./alert-queue";
import { adminEmails } from "./auth";
import { getLatestObservations, getMarketOverviewRows, getWatchlist, getWatchlistMetricAges } from "./db";
import { fetchGeneralNews } from "./finnhub";
import { MAX_AGE_DAYS } from "./freshness";
import { readJsonKv, writeJsonKv } from "./kv";
import { lastFinishedSession, nextSession } from "./market-clock";
import { readScanStatus } from "./market-scan";
import { lastSummary } from "./own-lists";
import { pushConfigured } from "./push";
import { readRegimeSnapshot } from "./regime-store";
import { dueSession } from "./scan-dispatch";
import { sbUserEmail } from "./supabase";
import type { Env } from "./types";

// ── The daily check of the site itself ───────────────────────────────────────
// When a source or a timed job fails, the page goes on with the last good data
// and nobody hears of it: Barchart and YCharts were silent for weeks before
// anyone looked. So once a day, with the first alerts run after midnight UTC
// (the evening in New York, when the market scan is stored), this looks for
// what has had nothing new for too long and tells the admin, nobody else.
//
// What is late is told once, and again after a week. The market scan is told
// after every session it misses: the button on its card starts it.
//
// An error on the way leaves the day open, and the next runs try again. That
// the Worker itself has stopped can only be seen from outside: the workflow of
// the market scan looks at /api/status (cloudflare/scan/site-check.mjs).

const CHECK_KEY = "site_check";
const ADMINS_KEY = "admins";
const HOUR = 3600_000;
const SCAN_TIME = 2.5 * HOUR;   // what the market scan may take, with a second start
const ROWS_AGE = 6 * HOUR;      // the regime, futures and crypto: new every 30 minutes
const STOCKS_AGE = 12 * HOUR;   // the watchlist: every 6 hours while the market is closed
const TELL_AGAIN = 7 * 24 * HOUR;
const NAMES = 5;                // in one message

/** What the Worker knows by name: the indicators, and the symbols of Futures & Crypto. */
export interface SiteParts { indicators: Record<string, string>; market: string[] }
/** since: the day of its last data, for the market scan the session it misses. tab: where it is on the site. */
export interface Late { name: string; since: string; tab: string }
interface CheckState {
  at: string;                                     // ISO time
  late: Array<{ name: string; since: string }>;
  told: boolean;                                  // false: there was no admin to tell
  said: Record<string, string>;                   // what is late → when that was told
}

const dayOf = (at: string | undefined) => (at ?? "").slice(0, 10);

/** The sessions that have ended since that day. */
function sessionsSince(date: string, now: Date): number {
  if (!/^\d{4}-\d\d-\d\d$/.test(date)) return Infinity;
  const last = lastFinishedSession(now);
  let n = 0;
  for (let d = nextSession(date); d <= last && n < 30; d = nextSession(d)) n++;
  return n;
}

/** Everything that has had nothing new for too long, the market scan first. */
export async function whatIsLate(env: Env, parts: SiteParts, now = new Date()): Promise<Late[]> {
  const late: Late[] = [];
  const fresh = (at: string | undefined, age: number) => now.getTime() - Date.parse((at ?? "").replace(" ", "T")) < age;

  const due = dueSession(new Date(now.getTime() - SCAN_TIME));
  const scanned = (await readScanStatus(env.DB))?.scan_date ?? "";
  if (scanned < due) late.push({ name: "Market Scan", since: due, tab: "signals" });

  // The days an indicator may be old, counted in sessions: it is told just
  // before the score goes on without it.
  const latest = await getLatestObservations(env.DB);
  for (const [id, days] of Object.entries(MAX_AGE_DAYS)) {
    const since = dayOf(latest[id]?.as_of);
    if (sessionsSince(since, now) >= Math.floor((days * 5) / 7)) late.push({ name: parts.indicators[id] ?? id, since, tab: "prediction" });
  }
  const regime = await readRegimeSnapshot(env);
  if (!fresh(regime?.computed_at, ROWS_AGE)) late.push({ name: "Market Regime", since: dayOf(regime?.computed_at), tab: "prediction" });

  // Some symbols have an old row as well, in capitals.
  const rows = new Map<string, string>();
  for (const { symbol, updated_at } of await getMarketOverviewRows(env.DB, parts.market)) {
    const key = String(symbol).toLowerCase();
    if (String(updated_at) > (rows.get(key) ?? "")) rows.set(key, String(updated_at));
  }
  const oldest = rows.size < parts.market.length ? undefined : [...rows.values()].sort()[0];
  if (!fresh(oldest, ROWS_AGE)) late.push({ name: "Futures & Crypto", since: dayOf(oldest), tab: "global" });

  // A few stocks by name (one that was renamed or delisted stays behind alone).
  const stocks = (await getWatchlist(env.DB)).map((w) => w.symbol);
  const ages = await getWatchlistMetricAges(env.DB, stocks);
  const old = stocks.filter((s) => !(ages[s] * 1000 < STOCKS_AGE));
  const sinceOf = (s: string) => (ages[s] ? new Date(now.getTime() - ages[s] * 1000).toISOString().slice(0, 10) : "");
  if (old.length > 3) late.push({ name: "Watchlist", since: old.map(sinceOf).sort()[0], tab: "watchlist" });
  else late.push(...old.map((s) => ({ name: s, since: sinceOf(s), tab: "watchlist" })));

  // Headlines are only fetched when somebody reads them, so this asks for some.
  // The same key brings the earnings dates.
  const key = env.FINNHUB_KEY;
  if (key) {
    const answers = async () => (await fetchGeneralNews("general", key, 1, 10_000)).length > 0;
    if (!(await answers()) && !(await answers())) late.push({ name: "News", since: "", tab: "market" });
  }

  // Tonight's may still wait for the scores.
  if (env.PUSH_ENABLED === "true" && pushConfigured(env)) {
    const summary = await lastSummary(env);
    if (sessionsSince(summary, now) > 1) late.push({ name: "After-close summary", since: summary, tab: "notifications" });
  }
  return late;
}

/** Called when an admin opens the site signed in: alerts are sent to an account, and Supabase finds none by its e-mail address. */
export async function rememberAdmin(env: Env, id: string): Promise<void> {
  const { ids = [] } = await readJsonKv<{ ids: string[] }>(env, ADMINS_KEY);
  if (!ids.includes(id)) await writeJsonKv(env, ADMINS_KEY, { ids: [...ids, id] });
}

/** Those of them who still are one. */
async function admins(env: Env): Promise<string[]> {
  const { ids = [] } = await readJsonKv<{ ids: string[] }>(env, ADMINS_KEY);
  const emails = adminEmails(env);
  const still = await Promise.all(ids.map(async (id) => emails.includes(await sbUserEmail(env, id))));
  return ids.filter((_, i) => still[i]);
}

/** Once a day. What it has to say waits in the queue, for the alerts run that follows. Returns a log line. */
export async function siteCheck(env: Env, parts: SiteParts, now = new Date()): Promise<string> {
  const last = await readJsonKv<CheckState>(env, CHECK_KEY);
  if (dayOf(last.at) === dayOf(now.toISOString())) return "site check: done today";
  const late = await whatIsLate(env, parts, now);
  const to = await admins(env);

  const keyOf = (x: Late) => `${x.name} ${x.since}`.trim();
  const said = Object.fromEntries(late.map(keyOf).flatMap((k) => (last.said?.[k] ? [[k, last.said[k]]] : [])));
  const tell = late.some((x) => !(now.getTime() - Date.parse(said[keyOf(x)]) < TELL_AGAIN));
  if (tell && to.length) {
    const names = late.map((x) => x.name);
    const body = [...names.slice(0, NAMES), ...(names.length > NAMES ? [`+${names.length - NAMES}`] : [])].join(" · ");
    await queueAlerts(env, to.map((user_id) => ({ user_id, kind: "check" as const, title: "Site check: data not updated", body, url: `/#${late[0].tab}` })));
    for (const x of late) said[keyOf(x)] = now.toISOString();
  }
  const state: CheckState = { at: now.toISOString(), late: late.map(({ name, since }) => ({ name, since })), told: !tell || to.length > 0, said };
  await writeJsonKv(env, CHECK_KEY, state);
  return `site check: ${late.length ? `late: ${late.map(keyOf).join(", ")}; ${tell ? `told ${to.length}` : "told before"}` : "all up to date"}`;
}

/** The last one, for /api/status. */
export async function lastSiteCheck(env: Env): Promise<Pick<CheckState, "at" | "late" | "told"> | null> {
  const { at, late = [], told = true } = await readJsonKv<CheckState>(env, CHECK_KEY);
  return at ? { at, late, told } : null;
}
