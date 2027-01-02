import type { Env, MarketRegime } from "./types";
import { FOCUS_MIN, type WatchMetrics } from "./analysis";
import { NOT_SET_UP, alertRecipients, alertSymbols, queueAlerts, sendQueued } from "./alert-queue";
import { getWatchlist, getWatchlistMetricsFor, upsertWatchlistMetrics } from "./db";
import { upcomingEarnings } from "./earnings";
import { readJsonKv, writeJsonKv } from "./kv";
import { isSession, lastFinishedSession, nextSession, nyClock } from "./market-clock";
import { pushConfigured } from "./push";
import { getRegime } from "./regime-store";
import { loadWatchContext, scoreSymbols } from "./score";
import { buyStopAlert, crossed, findBuyPoints, pushBuyPoints, type BuyPointAlert, type SetupFacts } from "./setup-alerts";
import { fetchDayQuotes } from "./yahoo";

// ── Alerts on the stocks of users' own lists ─────────────────────────────────
// The */30 cron looks after the default watchlist. What else is on the lists
// of users who asked for alerts is looked after here, by a cron of its own (15
// and 45 minutes past, with its own 50 requests):
//   • after the close it scores those stocks on the finished day, a few per
//     run, and keeps the buy-stops that wait for the next session;
//   • while that session trades it compares them with the day's high, one
//     request per 20 stocks, and looks closer at the ones that opened with a gap;
//   • at 18:45 in New York, with the day's data in, it sends the after-close
//     summary: the index, the regime, and the setups and earnings on the list.
// Only stocks are known here; whose they are, Supabase knows (alert-queue.ts).

const STATE_KEY = "own_lists";
const OPEN = 9 * 60 + 30;
const FINAL = 16 * 60 + 15;            // when the day's bars are final (market-clock.ts)
const SUMMARY_FROM = 18 * 60 + 40;     // after both breadth jobs, summer and winter
const SUMMARY_ANYWAY = 20 * 60 + 40;   // even if some stocks aren't scored yet
const SCORES_PER_RUN = 15;             // two years of daily bars each: the CPU budget
const GAP = 1.07;                      // an EP opens 8% up; the first five minutes may take some back
const GAPS_PER_RUN = 5;
const US_LISTED = /^[A-Z0-9][A-Z0-9-]{0,9}$/;   // listings abroad have a dot: "0700.HK"
const NEW_YORK = "America/New_York";
const MIN_DOLLAR_VOL = 2e7, MIN_PRICE = 10;   // as in signal-log.ts

interface State {
  session: string;                     // the finished session these are from:
  scored: string[];                    // the stocks looked at
  again: string[];                     // those Yahoo had nothing for, asked about once more
  stops: Record<string, SetupFacts[]>; // their buy-stops for the next one
  summary: string;                     // the last session summed up
}

/** The buy-stops that wait for the next session, on finished bars: the entries of the Trade Plan. */
export function buyStops(m: WatchMetrics): SetupFacts[] {
  const now = { score: m.focus_score ?? null, stress: m.stress ?? null };
  const setups = (m.setups ?? []).filter((x) =>
    x.entry_type === "stop" && x.state === "ready" && x.code !== "EP" && !(x.code === "PB21" && x.stress_warning));
  if (setups.length) return setups.map((x) => ({ setup: x.code, day: x.signal_date, label: x.label, trigger: x.trigger, stop: x.stop, ...now }));
  if (m.plan_kind === "breakout" && m.focus_score >= FOCUS_MIN && m.entry != null && m.stop != null &&
      (m.dollar_vol ?? 0) >= MIN_DOLLAR_VOL && (m.price ?? 0) >= MIN_PRICE) {
    return [{ setup: "BASE", day: m.as_of ?? "", label: m.plan_label ?? "Base breakout", trigger: m.entry, stop: m.stop, ...now }];
  }
  return [];
}

/** The last session summed up, "" before the first. */
export const lastSummary = async (env: Env): Promise<string> => (await readJsonKv<State>(env, STATE_KEY)).summary ?? "";

/** One run of the alerts cron. Returns a log line. */
export async function runUserAlerts(env: Env, now = new Date()): Promise<string> {
  if (env.PUSH_ENABLED !== "true" || !pushConfigured(env)) return "alerts: push disabled";
  const said = [await sendQueued(env, 20)];   // what waited for quiet hours to end
  if (said[0] === NOT_SET_UP) return said[0];
  const step = async (name: string, fn: () => Promise<string>) => {
    try { said.push(await fn()); } catch (e) { said.push(`${name} failed`); console.error(`alerts: ${name} failed`, e); }
  };

  const defaults = (await getWatchlist(env.DB)).map((w) => w.symbol);
  const own = (await alertSymbols(env) ?? []).filter((s) => US_LISTED.test(s) && !defaults.includes(s));
  const state: State = { session: "", scored: [], again: [], stops: {}, summary: "", ...await readJsonKv<State>(env, STATE_KEY) };
  const ny = nyClock(now);
  if (isSession(ny.date) && ny.minutes >= OPEN && ny.minutes < FINAL) {
    if (own.length) await step("buy points", () => watch(env, own, defaults, state, ny));
  } else {
    if (own.length) await step("scoring", () => score(env, own, state, lastFinishedSession(now)));
    await step("summary", () => summary(env, own, defaults, state, now));
  }
  return said.join("; ");
}

// ── After the close ──────────────────────────────────────────────────────────
async function score(env: Env, own: string[], state: State, session: string): Promise<string> {
  if (state.session !== session) Object.assign(state, { session, scored: [], again: [], stops: {} });
  const left = () => own.filter((s) => !state.scored.includes(s));
  const first = left().length > 0;
  const todo = (first ? left() : state.again).slice(0, SCORES_PER_RUN);
  if (!todo.length) return `${own.length} own stocks ready`;
  const done = await scoreSymbols(todo.map((symbol) => ({ symbol, name: null })), await loadWatchContext(env));
  for (const { metrics, bars, complete } of done) {
    if (!complete || bars[bars.length - 1].date !== session) continue;   // it didn't trade that day
    const stops = buyStops(metrics);
    if (stops.length) state.stops[metrics.symbol] = stops;
  }
  if (first) {
    state.scored.push(...todo);
    state.again.push(...todo.filter((s) => !done.some((d) => d.metrics.symbol === s)));
  } else state.again = state.again.slice(todo.length);
  await writeJsonKv(env, STATE_KEY, state);
  // The Watchlist page reads these scores too.
  await upsertWatchlistMetrics(env.DB, done.map(({ metrics }) => ({ symbol: metrics.symbol, focus_score: metrics.focus_score ?? 0, payload: metrics })));
  return `${done.length}/${todo.length} own stocks scored, ${left().length} to go`;
}

// ── While the session trades ─────────────────────────────────────────────────
async function watch(env: Env, own: string[], defaults: string[], state: State, ny: { date: string; minutes: number }): Promise<string> {
  const stops = state.session && nextSession(state.session) === ny.date ? state.stops : {};
  const quotes = await fetchDayQuotes(own);
  const found: BuyPointAlert[] = [];
  const gaps: string[] = [];
  for (const symbol of own) {
    const q = quotes.get(symbol);
    if (!q || q.date !== ny.date || q.tz !== NEW_YORK) continue;
    const hit = (stops[symbol] ?? []).find((x) => crossed(x, q.high));
    if (hit) found.push(buyStopAlert(`own:${symbol}:${ny.date}`, symbol, hit));
    if (q.prev && q.open >= q.prev * GAP) gaps.push(symbol);
  }
  // A gap is only an EP with the volume and the months before it: that takes
  // the stock's daily bars. On a day with many, each run looks at the next few.
  const from = (Math.floor(ny.minutes / 30) * GAPS_PER_RUN) % Math.max(1, gaps.length);
  const look = [...gaps, ...gaps].slice(from, from + Math.min(GAPS_PER_RUN, gaps.length));
  if (look.length) found.push(...findBuyPoints(await scoreSymbols(look.map((symbol) => ({ symbol, name: null })), await loadWatchContext(env)), []));
  return `${quotes.size}/${own.length} own stocks quoted, ${Object.keys(stops).length} with a buy-stop, ${gaps.length} gaps, buy points: ${await pushBuyPoints(env, found, defaults)}`;
}

// ── The after-close summary ──────────────────────────────────────────────────
const signed = (v: number, digits: number) => `${v < 0 ? "−" : "+"}${Math.abs(v).toFixed(digits)}`;
const some = (list: string[]) => (list.length > 5 ? `${list.slice(0, 4).join(", ")} and ${list.length - 4} more` : list.join(", "));

export function summaryText(
  day: { sp500: number | null; regime: Pick<MarketRegime, "label" | "score">; next: string },
  list: { setups: string[]; earnings: string[]; size: number },
): { title: string; body: string } {
  const weekday = new Date(`${day.next}T00:00:00Z`).toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" });
  return {
    title: day.sp500 == null ? "US close" : `US close: S&P 500 ${signed(day.sp500, 2)}%`,
    body: [
      `Regime ${day.regime.label} (${signed(day.regime.score, 1)})`,
      list.setups.length ? `Setups: ${some(list.setups)}` : list.size ? "No setups on your list" : "",
      list.earnings.length ? `Earnings ${weekday}: ${some(list.earnings)}` : "",
    ].filter(Boolean).join(" · "),
  };
}

async function summary(env: Env, own: string[], defaults: string[], state: State, now: Date): Promise<string> {
  const ny = nyClock(now), session = lastFinishedSession(now);
  if (state.summary === session) return "summary sent";
  // That evening, or the night after it.
  const evening = ny.date === session;
  if (evening ? ny.minutes < SUMMARY_FROM : Date.parse(ny.date) - Date.parse(session) > 86400_000 || ny.minutes > 8 * 60) return "no summary now";
  if (evening && ny.minutes < SUMMARY_ANYWAY && !(state.session === session && own.every((s) => state.scored.includes(s))) && own.length) return "summary waits for the scores";

  const { map } = await getWatchlistMetricsFor(env.DB, defaults);
  const setups = defaults.filter((s) => {
    const m = map[s] as WatchMetrics | undefined;
    return m?.as_of === session && buyStops(m).length > 0;
  });
  if (state.session === session) setups.push(...own.filter((s) => state.stops[s]));
  const next = nextSession(session);
  const all = [...defaults, ...own];
  let earnings: string[] = [];
  if (env.FINNHUB_KEY) {
    const saving: Promise<unknown>[] = [];
    try {
      const { rows } = await upcomingEarnings(env.DB, env.FINNHUB_KEY, all, next, (work) => saving.push(work));
      earnings = rows.filter(([symbol, date]) => date === next && all.includes(symbol)).map(([symbol]) => symbol);
    } catch (e) { console.error("alerts: earnings failed", e); }
    await Promise.allSettled(saving);
  }
  const recipients = await alertRecipients(env, "summary", { symbols: [...new Set([...setups, ...earnings])], defaults });
  if (recipients?.length) {
    const index = (await fetchDayQuotes(["^GSPC"])).get("^GSPC");
    const day = { sp500: index?.date === session ? index.chg : null, regime: await getRegime(env), next };
    await queueAlerts(env, recipients.map((r) => ({
      user_id: r.user_id, kind: "summary" as const, url: "/#signals",
      ...summaryText(day, { setups: setups.filter((s) => r.symbols.includes(s)), earnings: earnings.filter((s) => r.symbols.includes(s)), size: r.list_size }),
    })));
  }
  state.summary = session;
  await writeJsonKv(env, STATE_KEY, state);
  return `summary of ${session} for ${recipients?.length ?? 0} users, ${recipients?.length ? await sendQueued(env) : "nothing to send"}`;
}
