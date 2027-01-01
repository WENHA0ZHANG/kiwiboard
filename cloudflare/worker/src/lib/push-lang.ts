import type { PushMessage } from "./push";
import { sbSelect } from "./supabase";
import type { Env } from "./types";

// ── Pushes in the user's language ────────────────────────────────────────────
// Alerts are written, and kept in the log, in English; the site puts them into
// the user's language when it lists them (cloudflare/pages/lang/). A push is
// shown by the phone itself, so its text is translated here before it is sent,
// with the same words as there. What isn't known here stays English.

const ZH: Record<string, string> = {
  "Strong Buy": "强烈买入", "Buy": "买入", "Cautious Buy": "谨慎买入", "Neutral": "中性", "Caution": "谨慎", "Risk": "风险", "Strong Risk": "高风险",
  "Tight pullback": "窄幅回踩", "21 EMA pullback": "回踩 21 EMA", "IPO base": "新股平台", "Base": "平台",
  "High Tight Flag": "高窄旗形", "Bull Flag": "牛旗", "Pennant": "三角旗", "VCP": "VCP", "Cup & Handle": "杯柄形态", "Cup (No Handle)": "杯形（无柄）",
  "Ascending Triangle": "上升三角形", "Inverse H&S": "头肩底",
  "Buy near the close if it holds": "守住涨幅就在收盘前买入", "US close": "美股收盘", "No setups on your list": "你的自选没有形态",
  "Test": "测试", "Alerts work on this device.": "这台设备可以收到提醒。",
  Mon: "周一", Tue: "周二", Wed: "周三", Thu: "周四", Fri: "周五",
};
const word = (text: string) => ZH[text] ?? text;
const label = (text: string) => text.endsWith(" (W)") ? `${word(text.slice(0, -4))}（周）` : word(text);
const list = (text: string) => text.replace(/ and (\d+) more$/, " 和另外$1个").replace(/, /g, "、");

const ZH_RULES: Array<[RegExp, (...found: string[]) => string]> = [
  [/^Regime: (.+) \((.+)\)$/, (band, score) => `市场状态：${word(band)}（${score}）`],
  [/^Regime (.+) \((.+)\)$/, (band, score) => `市场状态 ${word(band)}（${score}）`],
  [/^(Up|Down) from (.+)$/, (way, band) => `从${word(band)}${way === "Up" ? "上升" : "下降"}`],
  [/^Was (.+)$/, (band) => `之前是${word(band)}`],
  [/^(\S+): buy point hit$/, (symbol) => `${symbol}：触及买点`],
  [/^(\S+): EP gap \+(\d+)%$/, (symbol, gap) => `${symbol}：EP 跳空 +${gap}%`],
  [/^(\d+) buy points hit$/, (n) => `触及${n}个买点`],
  [/^(\S+): (.+?)(?: breakout)? above ([\d.]+)$/, (symbol, setup, price) => `${symbol}：${label(setup)}，突破 ${price}`],
  [/^(.+?)(?: breakout)? above ([\d.]+)$/, (setup, price) => `${label(setup)}，突破 ${price}`],
  [/^stop ([\d.]+)$/, (price) => `止损 ${price}`],
  [/^US close: S&P 500 (.+)$/, (change) => `美股收盘：标普500 ${change}`],
  [/^Setups: (.+)$/, (symbols) => `形态：${list(symbols)}`],
  [/^Earnings (\w+): (.+)$/, (day, symbols) => `${word(day)}财报：${list(symbols)}`],
];

function chinese(text: string): string {
  return text.split(" · ").map((part) => {
    for (const [pattern, say] of ZH_RULES) {
      const m = pattern.exec(part);
      if (m) return say(...m.slice(1));
    }
    return word(part);
  }).join(" · ");
}

const LANGUAGES: Record<string, (text: string) => string> = { zh: chinese };

/** The message in this language, or as it is. */
export function inLanguage(message: PushMessage, lang: string | undefined): PushMessage {
  const say = lang && Object.hasOwn(LANGUAGES, lang) ? LANGUAGES[lang] : null;
  return say ? { ...message, title: say(message.title), body: say(message.body) } : message;
}

const WAIT_MS = 3000;

/** user_id → the language they picked in Settings, else the one the site last
 *  showed them. One request; an alert doesn't wait long for it and then goes
 *  out in English. */
export async function languagesOf(env: Env, users: string[]): Promise<Map<string, string>> {
  const ids = [...new Set(users)];
  if (!ids.length) return new Map();
  try {
    const rows = await Promise.race([
      sbSelect<Array<{ user_id: string; picked: string | null; seen: string | null }>>(
        env, `user_settings?select=user_id,picked:settings->>lang,seen:settings->>lang_seen&user_id=in.(${ids.join(",")})`,
      ),
      new Promise<never>((_, no) => setTimeout(() => no(new Error("no answer")), WAIT_MS)),
    ]);
    return new Map(rows.map((r) => [r.user_id, r.picked || r.seen || "en"]));
  } catch (e) {
    console.warn("push: the languages didn't load, sending English", e);
    return new Map();
  }
}
