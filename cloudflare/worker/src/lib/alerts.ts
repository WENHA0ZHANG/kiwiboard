import type { Env, MarketRegime } from "./types";
import { alertRecipients, queueAlerts, sendQueued } from "./alert-queue";
import { readJsonKv, writeJsonKv } from "./kv";
import { deliver, pushConfigured, type AlertTarget } from "./push";
import { getRegime } from "./regime-store";
import { sbRpc } from "./supabase";

// ── Poor2Rich regime-change push alerts ─────────────────────────────────────
// Each cron tick computes the regime. A new band only counts once it shows up
// on CONFIRM_TICKS consecutive ticks (so a score hovering around a threshold
// doesn't spam), and the same band isn't announced twice within the cooldown.
// Who gets it is decided in Supabase (alert_recipients: each user's chosen
// bands; default Strong Buy / Buy / Cautious Buy / Risk / Strong Risk).

const CONFIRM_TICKS = 2;
const SAME_BAND_COOLDOWN_MS = 12 * 3600 * 1000;
const STATE_KEY = "regime_alert_state";

interface AlertState {
  stable: string | null;        // last confirmed band
  candidate: string | null;     // band seen on recent ticks but not confirmed yet
  candidateTicks: number;
  lastSent: { label: string; at: number } | null;
  model?: number;               // regime version the stable band came from
}

// Bands confirmed under an older regime model don't count: the switch to v2
// on 2026-11-28 changed the score's method, not the market, so its first
// reading becomes the new baseline instead of a "Regime changed" push.
const MODEL = 2;

// Same snapshot as GET /api/regime.
export async function currentRegime(env: Env): Promise<MarketRegime> {
  return getRegime(env);
}

// Bands from most bearish to most bullish (for "Up / Down from …").
const BAND_ORDER = ["Strong Risk", "Risk", "Caution", "Neutral", "Cautious Buy", "Buy", "Strong Buy"];

// Kept short on purpose: a lock-screen notification shows a line or two.
// No emoji; the notification already carries the app icon.
//   title "Regime: Buy (+4.7)"   body "Up from Cautious Buy"
export function regimeMessage(regime: MarketRegime, from: string | null) {
  const score = (regime.score >= 0 ? "+" : "") + regime.score.toFixed(1);
  let body = "";
  if (from && from !== regime.label) {
    const a = BAND_ORDER.indexOf(from);
    const b = BAND_ORDER.indexOf(regime.label);
    body = a >= 0 && b >= 0 ? `${b > a ? "Up" : "Down"} from ${from}` : `Was ${from}`;
  }
  return {
    title: `Regime: ${regime.label} (${score})`,
    body,
    url: "/#prediction",
    tag: "regime",
  };
}

// What a thumb up or down on this reading keeps: the points and what they came from.
export function regimeFacts(r: MarketRegime, from: string | null) {
  const inputs = Object.fromEntries(r.contributions.filter((c) => !c.stale).map((c) => [c.indicator_id, [Math.round(c.value * 100) / 100, c.points]]));
  return { model: r.version, at: r.computed_at, label: r.label, score: r.score, from, inputs };
}

// Called from the cron after fresh indicators are stored (and the snapshot
// recomputed, which it passes in). Returns a log line.
export async function checkRegimeAlert(env: Env, fresh?: MarketRegime): Promise<string> {
  const regime = fresh ?? await currentRegime(env);
  const label = regime.label;
  const st: AlertState = { stable: null, candidate: null, candidateTicks: 0, lastSent: null, ...await readJsonKv<AlertState>(env, STATE_KEY) };
  const save = () => writeJsonKv(env, STATE_KEY, st);
  const head = `regime ${label} ${regime.score.toFixed(2)}`;

  if (st.stable === null || st.model !== MODEL) { // first run or new model: remember, don't alert
    const was = st.stable;
    st.stable = label;
    st.candidate = null;
    st.candidateTicks = 0;
    st.model = MODEL;
    await save();
    return `${head} (baseline saved${was ? `; was ${was} under the old model` : ""})`;
  }
  if (label === st.stable) {
    if (st.candidate) { st.candidate = null; st.candidateTicks = 0; await save(); }
    return `${head} (unchanged)`;
  }

  st.candidateTicks = st.candidate === label ? st.candidateTicks + 1 : 1;
  st.candidate = label;
  if (st.candidateTicks < CONFIRM_TICKS) {
    await save();
    return `${head} (new band, waiting ${st.candidateTicks}/${CONFIRM_TICKS})`;
  }

  // Confirmed change.
  const from = st.stable;
  st.stable = label;
  st.candidate = null;
  st.candidateTicks = 0;
  const now = Date.now();
  const coolingDown = st.lastSent?.label === label && now - st.lastSent.at < SAME_BAND_COOLDOWN_MS;
  let outcome = "";
  if (env.PUSH_ENABLED !== "true" || !pushConfigured(env)) {
    outcome = "push disabled/not configured";
  } else if (coolingDown) {
    outcome = "same band announced <12h ago, skipped";
  } else {
    // Persist first so a failure mid-send can't cause a duplicate next tick.
    st.lastSent = { label, at: now };
    await save();
    const message = regimeMessage(regime, from);
    const recipients = await alertRecipients(env, "regime", { label });
    if (recipients) {
      const { title, body, url } = message;
      const data = regimeFacts(regime, from);
      await queueAlerts(env, recipients.map(({ user_id }) => ({ user_id, kind: "regime" as const, title, body, url, data })));
      // The run still has the watchlist to refresh: more than this goes out with the next one.
      return `${head} (changed from ${from}: for ${recipients.length} users, ${await sendQueued(env, 12)})`;
    }
    // Before section 8 of supabase/schema.sql.
    const targets = await sbRpc<AlertTarget[]>(env, "regime_alert_targets", { p_label: label });
    const r = await deliver(env, targets, message, "regime");
    return `${head} (changed from ${from}: pushed ${r.delivered}/${targets.length}, removed ${r.removed})`;
  }
  await save();
  return `${head} (changed from ${from}: ${outcome})`;
}
