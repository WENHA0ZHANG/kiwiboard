import type { Env } from "./types";
import { inLanguage, languagesOf } from "./push-lang";
import { sbDeleteSubscriptions, sbInsert, supabaseAdminConfigured } from "./supabase";
import { isKnownPushService, sendPush, type PushTarget, type VapidKeys } from "./webpush";

// ── Sending push messages ────────────────────────────────────────────────────

export interface AlertTarget extends PushTarget {
  user_id: string;
}

export interface PushMessage {
  title: string;
  body: string;
  url: string;
  /** A newer message with the same tag takes the place of the older one. */
  tag: string;
  /** Its number in the user's log: opening the message marks it as read there. */
  id?: number;
}

export function pushConfigured(env: Env): boolean {
  return Boolean(supabaseAdminConfigured(env) && env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY);
}

function vapidKeys(env: Env): VapidKeys {
  return {
    publicKey: env.VAPID_PUBLIC_KEY || "",
    privateKey: env.VAPID_PRIVATE_KEY || "",
    subject: env.VAPID_SUBJECT || "https://poortrader.com",
  };
}

/** One request per job, ten at a time, and one more if some devices are gone: those are deleted. */
export async function pushAll<T extends PushTarget>(
  env: Env, jobs: Array<{ to: T; message: PushMessage }>,
): Promise<{ reached: T[]; failed: number; removed: number }> {
  const vapid = vapidKeys(env);
  const reached: T[] = [];
  const gone = new Set<string>();
  let failed = 0;
  for (let i = 0; i < jobs.length; i += 10) {
    const batch = jobs.slice(i, i + 10);
    const results = await Promise.allSettled(batch.map(({ to, message }) =>
      isKnownPushService(to.endpoint)
        ? sendPush(to, message, vapid, { topic: message.tag.replace(/[^\w-]/g, "_").slice(0, 32), urgency: "high", ttl: 24 * 3600 })
        : Promise.resolve(400),
    ));
    results.forEach((r, j) => {
      const { to } = batch[j];
      const status = r.status === "fulfilled" ? r.value : 0;
      if (status >= 200 && status < 300) reached.push(to);
      else if (status === 404 || status === 410) gone.add(to.endpoint);
      else { failed++; console.warn(`push to ${new URL(to.endpoint).host} failed:`, r.status === "fulfilled" ? status : r.reason); }
    });
  }
  if (gone.size) {
    try { await sbDeleteSubscriptions(env, [...gone]); } catch (e) { console.error("push: removing old devices failed", e); }
  }
  return { reached, failed, removed: gone.size };
}

/** Sends one message to many devices at once, in their users' languages, and writes it into the logs in English. */
export async function deliver(
  env: Env, targets: AlertTarget[], message: PushMessage, kind: string,
): Promise<{ delivered: number; failed: number; removed: number }> {
  const langs = await languagesOf(env, targets.map((t) => t.user_id));
  const { reached, failed, removed } = await pushAll(env, targets.map((to) => ({ to, message: inLanguage(message, langs.get(to.user_id)) })));
  const users = [...new Set(reached.map((t) => t.user_id))];
  try {
    await sbInsert(env, "notification_log", users.map((user_id) => ({
      user_id, kind, title: message.title, body: message.body, url: message.url,
    })));
  } catch (e) { console.error("push: writing the log failed", e); }
  return { delivered: reached.length, failed, removed };
}
