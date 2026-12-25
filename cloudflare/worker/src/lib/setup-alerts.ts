import type { Env } from "./types";
import type { YahooBar } from "./yahoo";
import { RULES, type WatchMetrics } from "./analysis";
import type { SignalRow, SignalSetup } from "./signal-log";
import { alertRecipients, queueAlerts, sendQueued } from "./alert-queue";
import { readJsonKv, writeJsonKv } from "./kv";
import { deliver, pushConfigured, type AlertTarget } from "./push";
import { sbRpc } from "./supabase";

// ── Buy-point push alerts ───────────────────────────────────────────────────
// While the US session trades, every */30 refresh of the default watchlist
// looks at each refreshed symbol's still-forming daily bar for:
//   • a logged buy-stop (tight pullback, 21 EMA pullback, IPO base, base
//     breakout) whose trigger today's high has crossed, inside its valid sessions;
//   • an EP gap forming today (the tested trade buys it near the close).
// The other stocks on users' lists are watched by lib/own-lists.ts. Each one
// goes out once, to the users who have the stock on their list and turned
// "Buy points" on in Settings (notification_prefs.setup_alerts).
// The signal log still grades the trade from finished bars after the close.

const SENT_KEY = "setup_alerts:sent";
const KEEP_MS = 10 * 86400 * 1000;

/** The setup behind it. A thumb up or down on the site keeps this, by symbol, setup and day. */
export interface SetupFacts {
  setup: SignalSetup;
  day: string;              // the bar it formed on
  label: string;
  trigger: number;
  stop: number;
  score: number | null;     // the stock's Special Focus score
  stress: number | null;    // the market's stress count
}

export interface BuyPointAlert {
  key: string;
  symbol: string;
  title: string;
  body: string;
  about: SetupFacts;
}

const px = (v: number) => v.toFixed(2);

export const buyStopAlert = (key: string, symbol: string, about: SetupFacts): BuyPointAlert => ({
  key, symbol, title: `${symbol}: buy point hit`, body: `${about.label} above ${px(about.trigger)} · stop ${px(about.stop)}`, about,
});

/** Bases and IPO bases fill at the pivot itself; the other setups need a trade above it. */
export const crossed = (x: { setup: SignalSetup; trigger: number }, high: number) =>
  (x.setup === "BASE" || x.setup === "IPO" ? high >= x.trigger : high > x.trigger);

/** Buy points on today's forming bar, from the pending signals and the setups. */
export function findBuyPoints(
  scored: Array<{ metrics: WatchMetrics; bars: YahooBar[]; complete: boolean }>,
  active: SignalRow[],
): BuyPointAlert[] {
  const out: BuyPointAlert[] = [];
  for (const x of scored) {
    if (x.complete) continue;                       // only while the session trades
    const bars = x.bars;
    const n = bars.length;
    if (n < 2) continue;
    const today = bars[n - 1];
    const sym = x.metrics.symbol;

    for (const sig of active) {
      if (sig.symbol !== sym || sig.status !== "pending" || sig.entry_type !== "stop") continue;
      const t = bars.findIndex((b) => b.date === sig.signal_date);
      const k = n - 1 - t;                          // sessions since the signal bar
      if (t < 0 || k < 1 || k > sig.window) continue;
      if (!crossed(sig, today.high)) continue;
      out.push(buyStopAlert(`sig:${sig.id}`, sym, {
        setup: sig.setup, day: sig.signal_date, label: sig.label, trigger: sig.trigger, stop: sig.stop,
        score: x.metrics.focus_score ?? null, stress: sig.stress,
      }));
    }

    for (const s of x.metrics.setups ?? []) {
      if (s.code !== "EP" || s.state !== "forming") continue;
      const gap = (today.open / bars[n - 2].close - 1) * 100;
      out.push({
        key: `ep:${sym}:${s.signal_date}`,
        symbol: sym,
        title: `${sym}: EP gap +${gap.toFixed(0)}%`,
        body: `Buy near the close if it holds · stop ${px(s.stop)}`,
        about: {
          setup: "EP", day: s.signal_date, label: s.label, trigger: s.trigger, stop: s.stop,
          score: x.metrics.focus_score ?? null, stress: x.metrics.stress ?? null,
        },
      });
    }
  }
  return out;
}

/**
 * Pushes the buy points not sent yet to those who have the stock on their
 * list; `defaults` is the default watchlist, the admins' own. Returns a log line.
 */
export async function pushBuyPoints(env: Env, alerts: BuyPointAlert[], defaults: string[]): Promise<string> {
  if (!alerts.length) return "none";
  const sent = await readJsonKv(env, SENT_KEY);
  const due = alerts.filter((a, i) => !sent[a.key] && alerts.findIndex((b) => b.key === a.key) === i);
  if (!due.length) return `${alerts.length} already sent`;
  if (env.PUSH_ENABLED !== "true" || !pushConfigured(env)) return `${due.length} found, push disabled`;

  const now = Date.now();
  const markSent = async (list: BuyPointAlert[]) => {
    for (const a of list) sent[a.key] = now;
    for (const k of Object.keys(sent)) if (now - (sent[k] ?? 0) > KEEP_MS) delete sent[k];
    await writeJsonKv(env, SENT_KEY, sent);
  };

  const recipients = await alertRecipients(env, "setup", { symbols: due.map((a) => a.symbol), defaults });
  if (recipients) {
    await queueAlerts(env, recipients.flatMap((r) => due.filter((a) => r.symbols.includes(a.symbol)).map((a) => ({
      user_id: r.user_id, kind: "setup" as const, title: a.title, body: a.body, url: `/#chart/${a.symbol}`,
      data: { model: RULES, symbol: a.symbol, ...a.about },
    }))));
    await markSent(due);
    return `${due.map((a) => a.key).join(", ")} for ${recipients.length} users, ${await sendQueued(env)}`;
  }

  // Before section 8 of schema.sql: the default list's, to everyone with buy
  // points on. Each costs a request per device and one more, so a few per run.
  const targets = await sbRpc<AlertTarget[]>(env, "setup_alert_targets", {});
  const batch = due.slice(0, 3);
  await markSent(batch);   // first, so that a failure on the way can't send one twice
  const parts: string[] = [];
  for (const a of batch) {
    const r = await deliver(env, targets, { title: a.title, body: a.body, url: "/#watchlist", tag: `setup-${a.symbol}` }, "setup");
    parts.push(`${a.key} ${r.delivered}/${targets.length}`);
  }
  if (due.length > batch.length) parts.push(`${due.length - batch.length} left for the next run`);
  return parts.join(", ");
}
