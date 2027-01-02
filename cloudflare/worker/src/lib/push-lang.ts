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
    "Site check: data not updated": "网站检查：有数据没更新",
    "Market Scan": "全市场扫描", "Market Regime": "市场状态", "Futures & Crypto": "期货与加密货币", "Watchlist": "自选", "News": "资讯", "After-close summary": "收盘总结",
    "US High Yield Spread (OAS)": "美国高收益债利差（OAS）", "Fear & Greed Index": "恐惧与贪婪指数", "Put/Call Ratio (5-Day Avg)": "看跌/看涨比（5日平均）", "S&P 500 P/E Ratio": "标普500市盈率",
    "Nasdaq 100 P/E Ratio": "纳指100市盈率", "S&P 500 RSI (14-Day)": "标普500 RSI（14日）", "Nasdaq 100 > 20-Day MA (%)": "纳指100 > 20日均线（%）", "VIX (S&P 500 Volatility)": "VIX（标普500波动率）",
    "CBOE SKEW (Tail Risk)": "CBOE SKEW（尾部风险）", "10Y-2Y Yield Curve": "10Y-2Y 收益率曲线", "10Y Real Yield (TIPS)": "10年期实际利率（TIPS）", "10Y Treasury Yield": "10年期美债收益率",
    "MOVE (Bond Volatility)": "MOVE（债券波动率）", "Financial Conditions (NFCI)": "金融条件（NFCI）", "S&P 500 > 50-Day MA (%)": "标普500 > 50日均线（%）", "S&P 500 vs 52-Wk High (%)": "标普500距52周高点（%）",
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
    "Site check: data not updated": "網站檢查：有資料沒更新",
    "Market Scan": "全市場掃描", "Market Regime": "市場狀態", "Futures & Crypto": "期貨與加密貨幣", "Watchlist": "自選", "News": "新聞", "After-close summary": "收盤總結",
    "US High Yield Spread (OAS)": "美國高收益債利差（OAS）", "Fear & Greed Index": "恐懼與貪婪指數", "Put/Call Ratio (5-Day Avg)": "賣權/買權比（5日平均）", "S&P 500 P/E Ratio": "標普500本益比",
    "Nasdaq 100 P/E Ratio": "那斯達克100本益比", "S&P 500 RSI (14-Day)": "標普500 RSI（14日）", "Nasdaq 100 > 20-Day MA (%)": "那斯達克100 > 20日均線（%）", "VIX (S&P 500 Volatility)": "VIX（標普500波動率）",
    "CBOE SKEW (Tail Risk)": "CBOE SKEW（尾部風險）", "10Y-2Y Yield Curve": "10Y-2Y 殖利率曲線", "10Y Real Yield (TIPS)": "10年期實質利率（TIPS）", "10Y Treasury Yield": "10年期美債殖利率",
    "MOVE (Bond Volatility)": "MOVE（債券波動率）", "Financial Conditions (NFCI)": "金融狀況（NFCI）", "S&P 500 > 50-Day MA (%)": "標普500 > 50日均線（%）", "S&P 500 vs 52-Wk High (%)": "標普500距52週高點（%）",
  },
  forms: {
    regime: "市場狀態：$1（$2）", regimeLine: "市場狀態 $1（$2）", up: "從$1上升", down: "從$1下降", was: "之前是$1",
    hit: "$1：觸及買點", hits: "觸及$1個買點", gap: "$1：EP 跳空 +$2%",
    setup: "$1：$2，突破 $3", setupLine: "$1，突破 $2", stop: "停損 $1",
    close: "美股收盤：標普500 $1", setups: "型態：$1", earnings: "$1財報：$2",
  },
  weekly: "（週）", comma: "、", more: " 和另外$1個",
};

const KO: typeof ZH_HANT = {
  words: {
    "Strong Buy": "적극 매수", "Buy": "매수", "Cautious Buy": "신중 매수", "Neutral": "중립", "Caution": "주의", "Risk": "위험", "Strong Risk": "고위험",
    "Tight pullback": "좁은 눌림목", "21 EMA pullback": "21 EMA 눌림목", "IPO base": "IPO 베이스", "Base": "베이스",
    "High Tight Flag": "높고 좁은 깃발", "Bull Flag": "상승 깃발", "Pennant": "페넌트", "Cup & Handle": "컵앤핸들", "Cup (No Handle)": "컵 (손잡이 없음)",
    "Ascending Triangle": "상승 삼각형", "Inverse H&S": "역헤드앤숄더",
    "Buy near the close if it holds": "버티면 마감 직전에 매수", "US close": "미국장 마감", "No setups on your list": "내 목록에 셋업 없음",
    "Test": "테스트", "Alerts work on this device.": "이 기기에서 알림을 받을 수 있습니다.",
    "Mon": "월요일", "Tue": "화요일", "Wed": "수요일", "Thu": "목요일", "Fri": "금요일",
    "Site check: data not updated": "사이트 점검: 업데이트되지 않은 데이터",
    "Market Scan": "시장 스캔", "Market Regime": "시장 국면", "Futures & Crypto": "선물과 암호화폐", "Watchlist": "관심종목", "News": "뉴스", "After-close summary": "마감 요약",
    "US High Yield Spread (OAS)": "미국 하이일드 스프레드 (OAS)", "Fear & Greed Index": "공포와 탐욕 지수", "Put/Call Ratio (5-Day Avg)": "풋/콜 비율 (5일 평균)", "S&P 500 P/E Ratio": "S&P 500 PER",
    "Nasdaq 100 P/E Ratio": "나스닥 100 PER", "S&P 500 RSI (14-Day)": "S&P 500 RSI (14일)", "Nasdaq 100 > 20-Day MA (%)": "나스닥 100 > 20일선 (%)", "VIX (S&P 500 Volatility)": "VIX (S&P 500 변동성)",
    "CBOE SKEW (Tail Risk)": "CBOE SKEW (꼬리위험)", "10Y-2Y Yield Curve": "10년-2년 금리차", "10Y Real Yield (TIPS)": "10년물 실질금리 (TIPS)", "10Y Treasury Yield": "미국 10년물 국채 금리",
    "MOVE (Bond Volatility)": "MOVE (채권 변동성)", "Financial Conditions (NFCI)": "금융여건 (NFCI)", "S&P 500 > 50-Day MA (%)": "S&P 500 > 50일선 (%)", "S&P 500 vs 52-Wk High (%)": "S&P 500 52주 고점 대비 (%)",
  },
  forms: {
    regime: "시장 국면: $1 ($2)", regimeLine: "시장 국면 $1 ($2)", up: "$1에서 상향", down: "$1에서 하향", was: "이전: $1",
    hit: "$1: 매수 시점 도달", hits: "매수 시점 도달 $1개", gap: "$1: EP 갭 +$2%",
    setup: "$1: $2, $3 돌파", setupLine: "$1, $2 돌파", stop: "손절가 $1",
    close: "미국장 마감: S&P 500 $1", setups: "셋업: $1", earnings: "$1 실적 발표: $2",
  },
  weekly: " (주봉)", comma: ", ", more: " 외 $1개",
};

const JA: typeof ZH_HANT = {
  words: {
    "Strong Buy": "強い買い", "Buy": "買い", "Cautious Buy": "慎重な買い", "Neutral": "中立", "Caution": "注意", "Risk": "リスク", "Strong Risk": "高リスク",
    "Tight pullback": "小幅押し目", "21 EMA pullback": "21 EMA 押し目", "IPO base": "IPO ベース", "Base": "ベース",
    "High Tight Flag": "ハイタイトフラッグ", "Bull Flag": "上昇フラッグ", "Pennant": "ペナント", "Cup & Handle": "カップ＆ハンドル", "Cup (No Handle)": "カップ（取っ手なし）",
    "Ascending Triangle": "上昇三角形", "Inverse H&S": "逆三尊",
    "Buy near the close if it holds": "上げを保てば引け間際に買い", "US close": "米国市場の引け", "No setups on your list": "マイリストにセットアップなし",
    "Test": "テスト", "Alerts work on this device.": "このデバイスでアラートを受け取れます。",
    "Mon": "月曜", "Tue": "火曜", "Wed": "水曜", "Thu": "木曜", "Fri": "金曜",
    "Site check: data not updated": "サイト点検：未更新データあり",
    "Market Scan": "市場スキャン", "Market Regime": "相場局面", "Futures & Crypto": "先物と暗号資産", "Watchlist": "ウォッチリスト", "News": "ニュース", "After-close summary": "引け後のまとめ",
    "US High Yield Spread (OAS)": "米国HY債スプレッド（OAS）", "Fear & Greed Index": "恐怖と強欲指数", "Put/Call Ratio (5-Day Avg)": "プット/コール・レシオ（5日平均）", "S&P 500 P/E Ratio": "S&P 500 PER",
    "Nasdaq 100 P/E Ratio": "ナスダック100 PER", "S&P 500 RSI (14-Day)": "S&P 500 RSI（14日）", "Nasdaq 100 > 20-Day MA (%)": "ナスダック100 > 20日線（%）", "VIX (S&P 500 Volatility)": "VIX（S&P 500 のボラティリティ）",
    "CBOE SKEW (Tail Risk)": "CBOE SKEW（テールリスク）", "10Y-2Y Yield Curve": "10年-2年 金利差", "10Y Real Yield (TIPS)": "10年実質金利（TIPS）", "10Y Treasury Yield": "米10年国債利回り",
    "MOVE (Bond Volatility)": "MOVE（債券のボラティリティ）", "Financial Conditions (NFCI)": "金融環境（NFCI）", "S&P 500 > 50-Day MA (%)": "S&P 500 > 50日線（%）", "S&P 500 vs 52-Wk High (%)": "S&P 500 52週高値比（%）",
  },
  forms: {
    regime: "相場局面：$1（$2）", regimeLine: "相場局面 $1（$2）", up: "「$1」から上昇", down: "「$1」から低下", was: "これまで：$1",
    hit: "$1：買い場に到達", hits: "$1銘柄が買い場に到達", gap: "$1：EP ギャップ +$2%",
    setup: "$1：$2、$3 を上抜け", setupLine: "$1、$2 を上抜け", stop: "損切り $1",
    close: "米国引け：S&P 500 $1", setups: "セットアップ：$1", earnings: "$1の決算：$2",
  },
  weekly: "（週）", comma: "、", more: " ほか$1件",
};

const ES: typeof ZH_HANT = {
  words: {
    "Strong Buy": "Compra fuerte", "Buy": "Compra", "Cautious Buy": "Compra cauta", "Neutral": "Neutral", "Caution": "Cautela", "Risk": "Riesgo", "Strong Risk": "Riesgo alto",
    "Tight pullback": "Retroceso estrecho", "21 EMA pullback": "Retroceso a EMA 21", "IPO base": "Base IPO", "Base": "Base",
    "High Tight Flag": "Bandera alta y estrecha", "Bull Flag": "Bandera alcista", "Pennant": "Banderín", "Cup & Handle": "Taza con asa", "Cup (No Handle)": "Taza (sin asa)",
    "Ascending Triangle": "Triángulo ascendente", "Inverse H&S": "HCH invertido",
    "Buy near the close if it holds": "Si aguanta, compra cerca del cierre", "US close": "Cierre de EE. UU.", "No setups on your list": "Sin setups en tu lista",
    "Test": "Prueba", "Alerts work on this device.": "Las alertas funcionan en este dispositivo.",
    "Mon": "lunes", "Tue": "martes", "Wed": "miércoles", "Thu": "jueves", "Fri": "viernes",
    "Site check: data not updated": "Sitio: datos sin actualizar",
    "Market Scan": "Escáner del mercado", "Market Regime": "Régimen de mercado", "Futures & Crypto": "Futuros y cripto", "Watchlist": "Seguimiento", "News": "Noticias", "After-close summary": "Resumen del cierre",
    "US High Yield Spread (OAS)": "Diferencial high yield (OAS)", "Fear & Greed Index": "Índice Miedo y codicia", "Put/Call Ratio (5-Day Avg)": "Ratio Put/Call (media de 5 días)", "S&P 500 P/E Ratio": "PER del S&P 500",
    "Nasdaq 100 P/E Ratio": "PER del Nasdaq 100", "S&P 500 RSI (14-Day)": "RSI del S&P 500 (14 días)", "Nasdaq 100 > 20-Day MA (%)": "Nasdaq 100 > MM de 20 días (%)", "VIX (S&P 500 Volatility)": "VIX (volatilidad del S&P 500)",
    "CBOE SKEW (Tail Risk)": "CBOE SKEW (riesgo de cola)", "10Y-2Y Yield Curve": "Curva de rendimientos 10A-2A", "10Y Real Yield (TIPS)": "Tasa real a 10 años (TIPS)", "10Y Treasury Yield": "Tasa del Tesoro a 10 años",
    "MOVE (Bond Volatility)": "MOVE (volatilidad de los bonos)", "Financial Conditions (NFCI)": "Condiciones financieras (NFCI)", "S&P 500 > 50-Day MA (%)": "S&P 500 > MM de 50 días (%)", "S&P 500 vs 52-Wk High (%)": "S&P 500 vs. máx. 52 sem. (%)",
  },
  forms: {
    regime: "Régimen: $1 ($2)", regimeLine: "Régimen $1 ($2)", up: "Sube desde $1", down: "Baja desde $1", was: "Antes: $1",
    hit: "$1: en punto de compra", hits: "$1 puntos de compra alcanzados", gap: "$1: gap EP +$2%",
    setup: "$1: $2, sobre $3", setupLine: "$1, sobre $2", stop: "stop $1",
    close: "Cierre EE. UU.: S&P 500 $1", setups: "Setups: $1", earnings: "Resultados del $1: $2",
  },
  weekly: " (S)", comma: ", ", more: " y $1 más",
};

// The codes are those of kbLang in cloudflare/pages/index.html.
const LANGUAGES: Record<string, Language> = { zh: ZH, "zh-Hant": ZH_HANT, ko: KO, ja: JA, es: ES };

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
