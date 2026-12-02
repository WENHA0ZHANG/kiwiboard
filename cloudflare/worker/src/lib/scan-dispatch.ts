import type { Env } from "./types";
import { nyClock } from "./market-clock";
import type { ScanStatus } from "./market-scan";

// ── Starting the market scan from the Worker ────────────────────────────────
// The scan runs on GitHub Actions (.github/workflows/market-scan.yml), whose
// own schedule can start many hours late: the two runs for 2026-11-30 started
// about 12.5 h late, and the page kept the 11-27 scan. So the after-close cron
// (21:10 / 22:10 / 23:10 UTC) also starts the workflow through the GitHub API
// whenever the stored scan is behind, and the Market Scan card's reload button
// asks for the same. The workflow exits at once when the scan is already
// stored, so a spare start costs nothing.
//
// GH_DISPATCH_TOKEN: a fine-grained GitHub token for this repository only,
// with Actions read and write (Worker secret). Without it nothing is started.

const REPO = "WENHA0ZHANG/kiwiboard";
const WORKFLOW = "market-scan.yml";
const DISPATCH_KEY = "market_scan:dispatch";
/** A scan takes about 2 minutes on GitHub (plus queueing); no second start inside this. */
const RUNNING_MS = 15 * 60 * 1000;
/** After a scan that still ended behind (a market holiday), wait this long before another. */
const RETRY_AFTER_MS = 6 * 3600 * 1000;

const isWeekday = (date: string) => {
  const g = new Date(date + "T12:00:00Z").getUTCDay();
  return g >= 1 && g <= 5;
};
const prevDay = (date: string) => new Date(Date.parse(date + "T00:00:00Z") - 864e5).toISOString().slice(0, 10);

/** The latest session a scan should cover: today from 16:20 in New York, else the weekday before. */
export function dueSession(now = new Date()): string {
  const ny = nyClock(now);
  if (isWeekday(ny.date) && ny.minutes >= 16 * 60 + 20) return ny.date;
  let d = prevDay(ny.date);
  while (!isWeekday(d)) d = prevDay(d);
  return d;
}

/** True when the stored scan misses the latest closed session (and no recent scan already tried). */
export function scanBehind(status: ScanStatus | null, now = new Date()): boolean {
  if (!status) return true;
  if (status.scan_date >= dueSession(now)) return false;
  // On a market holiday the scan stores the session before, so it stays
  // "behind"; one try every few hours is enough then.
  const finished = Date.parse(status.finished_at);
  return !(now.getTime() - finished < RETRY_AFTER_MS);
}

export interface DispatchResult {
  started: boolean;   // this call started a scan
  running: boolean;   // a scan started in the last 15 minutes is probably still going
  reason: string;
}

/** Starts the scan workflow if the stored scan is behind. `why` goes to the log. */
export async function startScanIfBehind(env: Env, status: ScanStatus | null, why: string, now = new Date()): Promise<DispatchResult> {
  if (!scanBehind(status, now)) return { started: false, running: false, reason: "up to date" };
  if (!env.GH_DISPATCH_TOKEN) return { started: false, running: false, reason: "no GH_DISPATCH_TOKEN" };

  const row = await env.DB.prepare("SELECT value FROM kv_store WHERE key = ?").bind(DISPATCH_KEY).first<{ value: string }>();
  let prev: { at?: number; failed?: number } = {};
  try { prev = JSON.parse(row?.value ?? "{}"); } catch { prev = {}; }
  const last = Number(prev.at) || 0;
  if (now.getTime() - last < RUNNING_MS) {
    return prev.failed
      ? { started: false, running: false, reason: `last start failed (GitHub ${prev.failed})` }
      : { started: false, running: true, reason: "started at " + new Date(last).toISOString() };
  }

  // Mark first, so two clicks (or a click and the cron) can't both start one.
  await env.DB.prepare(
    "INSERT INTO kv_store (key, value, updated_at) VALUES (?, ?, datetime('now')) " +
      "ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
  ).bind(DISPATCH_KEY, JSON.stringify({ at: now.getTime(), why })).run();

  const resp = await fetch(`https://api.github.com/repos/${REPO}/actions/workflows/${WORKFLOW}/dispatches`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.GH_DISPATCH_TOKEN}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "kiwiboard-worker",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ ref: "main" }),
  });
  if (resp.status === 204) return { started: true, running: true, reason: why };
  const body = (await resp.text().catch(() => "")).slice(0, 200);
  console.error(`scan dispatch failed: GitHub ${resp.status} ${body}`);
  await env.DB.prepare("UPDATE kv_store SET value = ? WHERE key = ?")
    .bind(JSON.stringify({ at: now.getTime(), why, failed: resp.status }), DISPATCH_KEY).run();
  return { started: false, running: false, reason: `GitHub ${resp.status}` };
}
