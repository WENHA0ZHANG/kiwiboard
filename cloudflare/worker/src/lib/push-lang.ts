import type { PushMessage } from "./push";
import { sbSelect } from "./supabase";
import type { Env } from "./types";

// ── Pushes in the user's language ────────────────────────────────────────────
// Alerts are written, and kept in the log, in English; the site puts them into
// the user's language when it lists them (cloudflare/pages/lang/). A push is
// shown by the phone itself, so its text is translated here before it is sent,
// with the same words as there. What isn't known here stays English.

// The texts with something in them, such as a stock or a price. Each language
// has its own for every one of them ($1: the first thing found).
const FORMS = {
  regime: /^Regime: (.+) \((.+)\)$/,
  regimeLine: /^Regime (.+) \((.+)\)$/,
  up: /^Up from (.+)$/,
  down: /^Down from (.+)$/,
  was: /^Was (.+)$/,
  hit: /^(\S+): buy point hit$/,
  hits: /^(\d+) buy points hit$/,
  gap: /^(\S+): EP gap \+(\d+)%$/,
  setup: /^(\S+): (.+?)(?: breakout)? above ([\d.]+)$/,
  setupLine: /^(.+?)(?: breakout)? above ([\d.]+)$/,
  stop: /^stop ([\d.]+)$/,
  close: /^US close: S&P 500 (.+)$/,
  setups: /^Setups: (.+)$/,
  earnings: /^Earnings (\w+): (.+)$/,
};

interface Language {
  words: Record<string, string>;
  forms: Record<keyof typeof FORMS, string>;
  weekly: string;   // behind a pattern of the weekly chart
  comma: string;    // between the stocks of a list
  more: string;     // behind a list that names only some of them
}

const ZH = {
  words: {
    "Strong Buy": "强烈买入", "Buy": "买入", "Cautious Buy": "谨慎买入", "Neutral": "中性", "Caution": "谨慎", "Risk": "风险", "Strong Risk": "高风险",
    "Tight pullback": "窄幅回踩", "21 EMA pullback": "回踩 21 EMA", "IPO base": "新股平台", "Base": "平台",
    "High Tight Flag": "高窄旗形", "Bull Flag": "牛旗", "Pennant": "三角旗", "Cup & Handle": "杯柄形态", "Cup (No Handle)": "杯形（无柄）",
    "Ascending Triangle": "上升三角形", "Inverse H&S": "头肩底",
    "Buy near the close if it holds": "守住涨幅就在收盘前买入", "US close": "美股收盘", "No setups on your list": "你的自选没有形态",
    "Test": "测试", "Alerts work on this device.": "这台设备可以收到提醒。",
    "Mon": "周一", "Tue": "周二", "Wed": "周三", "Thu": "周四", "Fri": "周五",
  },
  forms: {
    regime: "市场状态：$1（$2）", regimeLine: "市场状态 $1（$2）", up: "从$1上升", down: "从$1下降", was: "之前是$1",
    hit: "$1：触及买点", hits: "触及$1个买点", gap: "$1：EP 跳空 +$2%",
    setup: "$1：$2，突破 $3", setupLine: "$1，突破 $2", stop: "止损 $1",
    close: "美股收盘：标普500 $1", setups: "形态：$1", earnings: "$1财报：$2",
  },
  weekly: "（周）", comma: "、", more: " 和另外$1个",
} satisfies Language;

// As it is written in Taiwan. Its type asks for everything the one above has.
const ZH_HANT: Language & { words: Record<keyof typeof ZH.words, string> } = {
  words: {
    "Strong Buy": "強力買進", "Buy": "買進", "Cautious Buy": "謹慎買進", "Neutral": "中性", "Caution": "謹慎", "Risk": "風險", "Strong Risk": "高風險",
    "Tight pullback": "窄幅拉回", "21 EMA pullback": "拉回 21 EMA", "IPO base": "新股平台", "Base": "平台",
    "High Tight Flag": "高窄旗形", "Bull Flag": "牛旗", "Pennant": "三角旗", "Cup & Handle": "杯柄型態", "Cup (No Handle)": "杯形（無柄）",
    "Ascending Triangle": "上升三角形", "Inverse H&S": "頭肩底",
    "Buy near the close if it holds": "守住漲幅就在收盤前買進", "US close": "美股收盤", "No setups on your list": "你的自選沒有型態",
    "Test": "測試", "Alerts work on this device.": "這台裝置可以收到提醒。",
    "Mon": "週一", "Tue": "週二", "Wed": "週三", "Thu": "週四", "Fri": "週五",
  },
  forms: {
    regime: "市場狀態：$1（$2）", regimeLine: "市場狀態 $1（$2）", up: "從$1上升", down: "從$1下降", was: "之前是$1",
    hit: "$1：觸及買點", hits: "觸及$1個買點", gap: "$1：EP 跳空 +$2%",
    setup: "$1：$2，突破 $3", setupLine: "$1，突破 $2", stop: "停損 $1",
    close: "美股收盤：標普500 $1", setups: "型態：$1", earnings: "$1財報：$2",
  },
  weekly: "（週）", comma: "、", more: " 和另外$1個",
};

// The codes are those of kbLang in cloudflare/pages/index.html.
const LANGUAGES: Record<string, Language> = { zh: ZH, "zh-Hant": ZH_HANT };

function translate({ words, forms, weekly, comma, more }: Language, text: string): string {
  const word = (part: string) => (Object.hasOwn(words, part) ? words[part] : undefined);
  const found = (part: string): string =>
    word(part) ?? (part.endsWith(" (W)") ? found(part.slice(0, -4)) + weekly : part.replace(/ and (\d+) more$/, more).replace(/, /g, comma));
  return text.split(" · ").map((part) => {
    for (const [form, pattern] of Object.entries(FORMS)) {
      const m = pattern.exec(part);
      if (m) return forms[form as keyof typeof FORMS].replace(/\$(\d)/g, (_, n) => found(m[Number(n)]));
    }
    return word(part) ?? part;
  }).join(" · ");
}

/** The message in this language, or as it is. */
export function inLanguage(message: PushMessage, lang: string | undefined): PushMessage {
  const to = lang && Object.hasOwn(LANGUAGES, lang) ? LANGUAGES[lang] : null;
  return to ? { ...message, title: translate(to, message.title), body: translate(to, message.body) } : message;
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
