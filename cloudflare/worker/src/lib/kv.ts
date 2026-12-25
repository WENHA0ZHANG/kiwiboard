import type { Env } from "./types";

// Small JSON values in the kv_store table of D1.

export async function readJsonKv<T = Record<string, number>>(env: Env, key: string): Promise<Partial<T>> {
  const row = await env.DB.prepare("SELECT value FROM kv_store WHERE key = ?").bind(key).first<{ value: string }>();
  try { return row ? JSON.parse(row.value) as Partial<T> : {}; } catch { return {}; }
}

export async function writeJsonKv(env: Env, key: string, value: unknown): Promise<void> {
  await env.DB.prepare(
    "INSERT INTO kv_store (key, value, updated_at) VALUES (?, ?, datetime('now')) " +
      "ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
  ).bind(key, JSON.stringify(value)).run();
}
