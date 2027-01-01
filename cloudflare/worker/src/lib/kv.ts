import type { Env } from "./types";

// Small JSON values in the kv_store table of D1.

export async function readJsonKv<T = Record<string, number>>(env: Env, key: string): Promise<Partial<T>> {
  const row = await env.DB.prepare("SELECT value FROM kv_store WHERE key = ?").bind(key).first<{ value: string }>();
  try { return row ? JSON.parse(row.value) as Partial<T> : {}; } catch { return {}; }
}

/**
 * Forgets who did what may be done only so often: after ten minutes at most
 * it doesn't matter any more, and the key has the visitor's IP address in it.
 */
export async function dropOldRateLimits(env: Env): Promise<number> {
  const { meta } = await env.DB.prepare(
    "DELETE FROM kv_store WHERE key >= 'ratelimit:' AND key < 'ratelimit;' AND updated_at < datetime('now', '-10 minutes')",
  ).run();
  return meta.changes;
}

export async function writeJsonKv(env: Env, key: string, value: unknown): Promise<void> {
  await env.DB.prepare(
    "INSERT INTO kv_store (key, value, updated_at) VALUES (?, ?, datetime('now')) " +
      "ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
  ).bind(key, JSON.stringify(value)).run();
}
