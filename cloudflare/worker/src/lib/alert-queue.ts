import { adminEmails } from "./auth";
import { pushAll, pushConfigured, type PushMessage } from "./push";
import { inLanguage, languagesOf } from "./push-lang";
import { requestsSoFar } from "./subrequests";
import { sbInsert, sbRpc } from "./supabase";
import type { Env } from "./types";
import type { PushTarget } from "./webpush";

// ── The alerts on their way to users ─────────────────────────────────────────
// Every alert is first written into its user's log in Supabase, marked "held".
// take_alerts() hands out those that may go now: not during the user's quiet
// hours, and never more than this run has requests left for. What stays is
// taken by a later run (there is one every 15 minutes, see index.ts).
//
// Whose watchlist a stock is on is worked out in Supabase (alert_recipients,
// section 8 of supabase/schema.sql). As long as that section hasn't been run,
// these functions say so and the callers send the way they did before.

const REQUESTS = 50;   // the free plan's limit for one run

export type AlertKind = "regime" | "setup" | "summary" | "check";   // check: for the admin only (site-check.ts)
export interface QueuedAlert {
  id?: number;                              // in the log, once it is there
  kind: AlertKind; title: string; body: string | null; url: string | null;
  data?: Record<string, unknown> | null;    // what it is about, in numbers: a thumb up or down on the site keeps them
}
export interface Recipient { user_id: string; symbols: string[]; list_size: number }

export const NOT_SET_UP = "alerts: section 8 of schema.sql isn't in Supabase yet";
const missing = (e: unknown) => String(e).includes("PGRST202");   // "could not find the function"

/** Who wants this alert, with those of `symbols` that are on their list. Null: not set up. */
export async function alertRecipients(
  env: Env, kind: AlertKind, about: { label?: string; symbols?: string[]; defaults?: string[] },
): Promise<Recipient[] | null> {
  try {
    return await sbRpc<Recipient[]>(env, "alert_recipients", {
      p_kind: kind, p_label: about.label ?? null, p_symbols: about.symbols ?? [],
      p_default: about.defaults ?? [], p_admins: adminEmails(env),
    });
  } catch (e) {
    if (missing(e)) return null;
    throw e;
  }
}

/** The stocks on the lists of users with buy-point or summary alerts. Null: not set up. */
export async function alertSymbols(env: Env): Promise<string[] | null> {
  try {
    return await sbRpc<string[]>(env, "alert_symbols", { p_admins: adminEmails(env) });
  } catch (e) {
    if (missing(e)) return null;
    throw e;
  }
}

export async function queueAlerts(env: Env, rows: Array<QueuedAlert & { user_id: string }>): Promise<void> {
  const log = rows.map((r) => ({ ...r, data: r.data ?? null, held: true }));
  try { await sbInsert(env, "notification_log", log); } catch (e) {
    if (!String(e).includes("PGRST204")) throw e;   // "no such column": section 9 of the schema isn't there yet
    await sbInsert(env, "notification_log", log.map((r) => ({ ...r, data: undefined })));
  }
}

const symbolOf = (a: QueuedAlert) => /#chart\/(.+)$/.exec(a.url ?? "")?.[1] ?? "";

/** What a device gets for a user's alerts: one message per kind, the newest of every kind but the buy points. */
export function toMessages(alerts: QueuedAlert[]): PushMessage[] {
  const out: PushMessage[] = [];
  const single = (a: QueuedAlert, tag: string) => out.push({ title: a.title, body: a.body ?? "", url: a.url || "/", tag, id: a.id });
  for (const kind of ["regime", "setup", "summary", "check"] as const) {
    const mine = alerts.filter((a) => a.kind === kind);
    const last = mine[mine.length - 1];
    if (!last) continue;
    if (kind !== "setup") single(last, kind);
    else if (mine.length === 1) single(last, `setup-${symbolOf(last)}`);
    else {
      // "COHR: Tight pullback above 262.26 · NVDA: EP gap +9%"
      const brief = (a: QueuedAlert) => (/: buy point hit$/.test(a.title) ? `${symbolOf(a)}: ${(a.body ?? "").split(" · ")[0]}` : a.title);
      out.push({ title: `${mine.length} buy points hit`, body: mine.map(brief).join(" · "), url: "/#notifications", tag: "setups" });
    }
  }
  return out;
}

/** Sends what may go out now, to at most `most` devices. Returns a log line. */
export async function sendQueued(env: Env, most = REQUESTS): Promise<string> {
  if (env.PUSH_ENABLED !== "true" || !pushConfigured(env)) return "alerts: push disabled";
  const room = Math.min(most, REQUESTS - requestsSoFar() - 4);   // this call, the languages, a removal, one to spare
  if (room < 1) return "alerts: no requests left";
  let users: Array<{ user_id: string; alerts: QueuedAlert[]; devices: PushTarget[] }>;
  try {
    users = await sbRpc(env, "take_alerts", { p_max: room });
  } catch (e) {
    if (missing(e)) return NOT_SET_UP;
    throw e;
  }
  const langs = await languagesOf(env, users.map((u) => u.user_id));
  const jobs = users.flatMap((u) => toMessages(u.alerts).map((m) => inLanguage(m, langs.get(u.user_id)))
    .flatMap((message) => u.devices.map((to) => ({ to, message }))))
    .slice(0, REQUESTS - requestsSoFar() - 2);   // only ever shorter for one user with many devices
  if (!jobs.length) return "alerts: none waiting";
  const r = await pushAll(env, jobs);
  return `alerts: ${users.length} users, pushed ${r.reached.length}/${jobs.length}, removed ${r.removed}`;
}
