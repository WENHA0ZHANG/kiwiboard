// ── Which stories to show ───────────────────────────────────────────────────
// A stock's news feed also brings every story that only lists it: of the
// newest eight, four named the stock in the title (49 stocks, 2027-01-01),
// while the same answer held enough that did. So the pages show stories that
// name it, and for a big day of an index one that says what moved the market.

interface Story { title: string; summary?: string; ts: number }

/** What a company is called in headlines, where its listed name says it differently. */
const CALLED: Record<string, string[]> = {
  GOOG: ["Google"], GOOGL: ["Google"], META: ["Facebook", "Instagram"], SPCX: ["SpaceX"], TSM: ["TSMC"], MSTR: ["MicroStrategy"],
  PG: ["P&G"], JNJ: ["J&J"], LLY: ["Lilly"], DIS: ["Disney"], KO: ["Coke"], PEP: ["Pepsi"], ON: ["Onsemi", "ON Semi"], SMCI: ["Supermicro"],
  JPM: ["JP Morgan"], BAC: ["BofA"], SCHW: ["Schwab"],
  SPY: ["S&P 500"], VOO: ["S&P 500"], IVV: ["S&P 500"], QQQ: ["Nasdaq"], QQQM: ["Nasdaq"], TQQQ: ["Nasdaq"],
  DIA: ["Dow"], IWM: ["Russell 2000", "Small Caps", "Small-Cap"],
  SMH: ["Chip Stocks", "Semiconductor"], SOXX: ["Chip Stocks", "Semiconductor"], SOXL: ["Chip Stocks", "Semiconductor"],
  "CL=F": ["Oil", "Crude"], "BZ=F": ["Oil", "Brent"], "NG=F": ["Natural Gas", "Nat-Gas", "LNG"], "ETH-USD": ["Ethereum", "Ether"],
  "ES=F": ["S&P 500"], "NQ=F": ["Nasdaq"], "YM=F": ["Dow"], "RTY=F": ["Russell 2000", "Small Caps", "Small-Cap"],
};
const LEGAL = new RegExp("[,.]?\\s+(" + [
  "inc(orporated)?", "corp(oration)?", "compan(y|ies)", "co", "ltd", "limited", "plc", "pbc", "llc", "l\\.?p", "n\\.?v", "s\\.?a", "a\\.?g", "se",
  "trust", "group", "holdings?", "class [a-c]", "common stock", "ordinary shares", "ad[rs]s?",
].join("|") + ")\\b\\.?", "gi");
/** First words that several names share or that headlines use as plain words (tried on 8,154 headlines): they don't tell a company on their own. */
const PLAIN = new Set(("advance advanced agree air alarm alliance allied american applied banco bank benchmark best big bill block blue box bright brown bullish " +
  "california canadian capital central champion charles check china choice citizens clear commerce commercial consolidated construction " +
  "core crown customers digital direxion dollar dow east eastern energy enterprise equity essential expand extra extreme fair federal " +
  "financial first five floor fortune four full future gaming gap gen general global gold grab grand health healthcare henry home host " +
  "independence independent international intuitive invesco iron ishares jack johnson joint jones las life live main martin match mobility " +
  "monday morgan nasdaq national new news northern nov nu old on one open option or pacific park pattern people performance popular post " +
  "power proshares public q2 range red rocket royal s&p science sea select service silicon slide smith south southern space spdr standard " +
  "stanley state strategy sun super taiwan target texas top tower trade travel twist u.s union united universal uranium us usa vaneck " +
  "vanguard venture victory west western wise").split(" "));
/** So "Target" counts in "Target Stock", "Target's", "Target (TGT)" and "on Target, Raises Price Target", not in "Price Target". */
const AS_A_NAME = "(?=['’]s|\\.com| ?\\(|, (raises|lowers|maintains)\\b| (stock|shares|inc|corp|co|ltd|limited|plc|companies|holdings?|group|earnings|q[1-4]|ceo)\\b)";
/** Tickers that are words of their own in a headline; they count as "$IT" or "(IT)" only. */
const WORDS = new Set("AI ALL API ARE CEO ETF EU EV FDA GDP IPO IT NEW NOW ON PC SEC SO TV UK US USA".split(" "));

const plain = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/'/g, "['’]");
const LETTER = "[A-Za-z0-9À-ɏ]";

/** How headlines write a company's name, as patterns. */
function companyCalled(name: string): string[] {
  const words = name.replace(/^the\s+/i, "").replace(/\.com\b/i, "").replace(LEGAL, "").replace(/[,.]+$/, "").trim().split(/\s+/);
  if (!words[0]) return [];
  const isPlain = (word: string) => PLAIN.has(word.toLowerCase().replace(/\.$/, ""));
  const common = isPlain(words[0]);
  if (words.length > 1 && (common || words[0].length < 3)) return [plain(words.slice(0, /^(of|and|&)$/i.test(words[1]) ? 3 : 2).join(" "))];
  if (common) return [plain(words[0]) + AS_A_NAME, `^${plain(words[0])}(?=:)`];
  const short = words[0].split("-")[0];   // "Freeport", not "Freeport-McMoRan"
  return [plain(short.length > 4 && !isPlain(short) ? short : words[0])];
}

/** Tells whether a headline names a stock, a coin or a commodity, by its name or its ticker. */
export function namesStock(symbol: string, name: string): (title: string) => boolean {
  const called = (CALLED[symbol] ?? []).map(plain);
  const coin = symbol.endsWith("-USD");
  if (!coin && !symbol.endsWith("=F")) called.push(...companyCalled(name));
  else if (!called.length && name) called.push(plain(name.replace(/^((micro|e-?mini) )+/i, "")) + "s?");   // "Soybean": soybeans too
  const byName = called.length ? new RegExp(`(?<!${LETTER})(${called.join("|")})(?!${LETTER})`, "i") : null;
  const ticker = coin ? symbol.slice(0, -4) : symbol;
  const byTicker = new RegExp((ticker.length > 1 && !WORDS.has(ticker) ? "(?<![A-Za-z0-9&])" : "(?<=\\$|: ?|\\()") +
    plain(ticker).replace("-", "[-.]") + "(?![A-Za-z0-9&])");
  return (title) => byTicker.test(title) || Boolean(byName?.test(title));
}

// Stories about saving, retiring and what a purchase long ago would be worth
// now, and lists of stocks to buy: they name a stock, but it isn't about it.
const NOISE = new RegExp([
  "\\bretire", "401\\(k\\)", "social security", "annuit", "ramsey", "financial advisor", "\\b\\d+-year-old", "\\bside hustle",
  "\\bif you('d| had)? (bought|invested|put)", "\\$[\\d,.]+k? ?(a|per|/) ?(month|year)", "\\$[\\d,]+ (in|into|invested)\\b.*\\b(ago|today|now|would)\\b",
  "what you.d have", "zacks analyst blog", "^bc-", "\\b\\d+ (\\w+ ){0,3}(stocks?|etfs?) (to|that|i|you)\\b", "\\betfs? (that|with|to)\\b",
  "[\u0370-\u1dff\u2e80-\ufaff]",   // other scripts: some titles end in stray letters
].join("|"), "i");

/** How much a story is about a stock: 3 its title names it, 2 that too but it is clickbait, 1 its summary does, 0 it only lists it. */
export function aboutStock(symbol: string, name: string): (a: Story) => number {
  const names = namesStock(symbol, name);
  return (a) => (names(a.title) ? (NOISE.test(a.title) ? 2 : 3) : a.summary && names(a.summary) ? 1 : 0);
}

/** The newest stories about a stock. Those that don't name it only fill up to three, where there is little news. */
export function storiesAbout<T extends Story>(all: T[], symbol: string, name: string, limit: number): T[] {
  const about = aboutStock(symbol, name);
  const ranked = once(all, 60).map((a) => ({ a, n: about(a) })).sort((x, y) => y.n - x.n || y.a.ts - x.a.ts);
  const named = ranked.filter((x) => x.n > 1).length;
  return ranked.slice(0, Math.min(limit, Math.max(named, 3))).map((x) => x.a).sort((a, b) => b.ts - a.ts);
}

/** Without the same title twice: several sites carry a story. */
function once<T extends Story>(all: T[], letters: number): T[] {
  const seen = new Set<string>();
  return all.filter((a) => { const k = a.title.toLowerCase().slice(0, letters); return !seen.has(k) && seen.add(k); });
}

// ── What moved the market ────────────────────────────────────────────────────
const MARKET = "(s&p( 500)?|nasdaq( 100| composite)?|qqq|dow( jones)?|wall street|stock (market|index(es)?|indices)|stocks|equities|markets?)";
const MOVES = {
  up: "(surg\\w+|soar\\w*|jump\\w*|rall(y|ies|ied)|rebound\\w*|climb\\w*|gains?|gained|higher|best|roar\\w*|bounc\\w*|recover\\w*|rocket\\w*|advanc\\w+|record)",
  down: "(plung\\w+|tumbl\\w+|stumbl\\w+|slump\\w*|sinks?|sank|drop\\w*|falls?|fell|fallen|falling|slid\\w*|sell-?offs?|rout(ed)?|crash\\w*|lower|" +
    "worst|dips?|slip\\w*|correction|sheds?|declin\\w+|bloodbath|plummet\\w*|wip\\w+ out)",
};
/** Said of what moves it: "Hawkish Vow Hits Stocks". */
const MOVED = {
  up: "(lifts?|boosts?|buoys?|cheers?|powers?|propels?)",
  down: "(hits?|rattles?|spooks?|batters?|drags? (down )?|weighs? on|hammers?|sinks?|shakes?|pressures?)",
};
const BETWEEN = "(\\W+[\\w&.'’%$-]+)";
const says = (way: "up" | "down") => new RegExp(
  `\\b${MARKET}\\b${BETWEEN}{0,5}?\\W+${MOVES[way]}\\b|\\b${MOVED[way]}${BETWEEN}?\\W+${MARKET}\\b`, "i");
const SAYS = { up: says("up"), down: says("down") };
const MOVE = { up: new RegExp(`\\b${MOVES.up}\\b`, "i"), down: new RegExp(`\\b${MOVES.down}\\b`, "i") };
const WRAP = /: stock market today$/i;   // such a title is about the market, whatever it starts with
const told = (t: string, way: "up" | "down") => SAYS[way].test(t) || (WRAP.test(t) && MOVE[way].test(t));
const ABOUT = new RegExp(MARKET, "i");
const WHY = /\b(as|after|on|amid|over|following|because|sparks?|sours?|fuels?|ignites?|triggers?|led by)\b/i;
const DRIVERS = new RegExp("\\b(" + [
  "fed", "fomc", "powell", "warsh", "jobs", "payrolls?", "cpi", "inflation", "rates?", "yields?", "recession", "tariffs?", "trade", "china", "war", "ceasefire",
  "iran", "oil", "trump", "election", "midterms?", "democrat(s|ic)?", "republicans?", "shutdown", "ai", "tech", "chips?", "nvidia", "huang", "earnings", "deal", "banks?",
].join("|") + ")\\b", "i");
const AT_CLOSE = /\b(ends?|ended|clos(e|es|ed|ing)|settles?|settled|finish(es|ed)?|posts?|stock market today)\b/i;
/** Nothing about the day: outlooks, advice, questions, the same sentence every day. */
const BESIDE = new RegExp([
  "exchange-traded funds", "portfolio", "dividend", "here.s (what|how|why)", "\\bhow (to|long|much)", "should you", "stocks? to (buy|watch|own|sell)",
  "\\bbuy(ing)? (the|this) ", "undervalued", "fair value", "price prediction", "since 19", "history", "snapshot", "technical analysis",
  "pre-?market", "pre-bell", "opening bell", "before the (bell|open)", "overnight", "futures", "to expect", "week ahead", "outlook",
  "savings", "\\bvs\\.?\\s", "live coverage", "\\?",
].join("|"), "i");

/** About the market itself: no advice, no questions, no word on years to come, nothing that is the same every day. */
const onMarket = ({ title: t, ts }: Story) => ABOUT.test(t) && !BESIDE.test(t) && !NOISE.test(t) &&
  !(t.match(/\b20\d\d\b/g) ?? []).some((year) => Number(year) > new Date(ts * 1000).getUTCFullYear());
/** Without what some end in: "… On Lower Oil — AAPL, SNAP, INTC In Focus", "…: Stock Market Today". */
const tidy = <T extends Story>(a: T): T =>
  ({ ...a, title: a.title.replace(/\s+[—–-]+\s+[A-Z][A-Z., ]* In Focus$|\s*:\s*Stock Market Today$/, "") });

/** The newest headlines on how the market moved. */
export function storiesOnMarket<T extends Story>(all: T[], limit: number): T[] {
  return once(all, 50).sort((a, b) => b.ts - a.ts)
    .filter((a) => onMarket(a) && (told(a.title, "up") || told(a.title, "down"))).slice(0, limit).map(tidy);
}

/** The headlines that say why an index rose or fell on a day, the best first; `all` is that day's news. */
export function storiesOfDay<T extends Story>(all: T[], date: string, up: boolean, limit: number): T[] {
  const open = Date.parse(`${date}T13:30:00Z`) / 1000;   // New York's open in summer, an hour before it in winter
  const points = (a: T): number => {
    const { title: t, ts } = a;
    if (ts < open || !onMarket(a) || !told(t, up ? "up" : "down")) return 0;
    const hours = (ts - open) / 3600;
    return 4 + (WHY.test(t) ? 2 : 0) + (DRIVERS.test(t) ? 2 : 0) + (AT_CLOSE.test(t) ? 1 : 0) +
      (hours >= 6.5 ? 2 : hours >= 3.5 ? 1 : 0) - (told(t, up ? "down" : "up") ? 1 : 0);
  };
  return once(all, 50)
    .map((a) => ({ a, p: points(a) }))
    .filter((x) => x.p > 0)
    .sort((x, y) => y.p - x.p || y.a.ts - x.a.ts)
    .slice(0, limit)
    .map((x) => tidy(x.a));
}
