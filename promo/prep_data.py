# Build assets/data.js for the promo from the live site and Yahoo.
#   python3 prep_data.py <dir-with-json>      (fetches first if the dir is empty)
# Candles: ^IXIC daily OHLC. Score: the site's own Market Regime history (v2,
# /api/indicator-history?indicator_id=market_regime). Tiles: the 10 scored
# indicators and the 6 stress checks, with the points they gave on 2026-11-20.
import json, os, sys, subprocess, datetime

D = sys.argv[1]
SERIES = ["market_regime", "vix", "us_high_yield_spread", "sp500_pe_ratio", "cnn_fear_greed_index", "cnn_put_call_options",
          "nasdaq100_above_20d_ma", "yc_10y_2y", "sp500_rsi", "nasdaq100_pe_ratio", "cboe_skew", "real_yield_10y",
          "move_index", "nfci", "sp500_above_50d_ma"]
os.makedirs(D, exist_ok=True)
for s in SERIES:
    p = os.path.join(D, s + ".json")
    if not os.path.exists(p):
        subprocess.run(["curl", "-s", "-A", "Mozilla/5.0", "-o", p,
                        f"https://poortrader.com/api/indicator-history?indicator_id={s}&days=420"], check=True)
if not os.path.exists(os.path.join(D, "IXIC.json")):
    subprocess.run(["curl", "-s", "-A", "Mozilla/5.0", "-o", os.path.join(D, "IXIC.json"),
                    "https://query2.finance.yahoo.com/v8/finance/chart/%5EIXIC?range=2y&interval=1d"], check=True)

ser = {s: json.load(open(os.path.join(D, s + ".json")))["series"] for s in SERIES}
START, END = "2026-01-28", "2026-11-27"
band = lambda s: ("Strong Buy" if s >= 9 else "Buy" if s >= 4.5 else "Cautious Buy" if s >= 1.5 else "Neutral" if s >= -1.5
                  else "Caution" if s >= -4.5 else "Risk" if s >= -9 else "Strong Risk")

y = json.load(open(os.path.join(D, "IXIC.json")))["chart"]["result"][0]
q = y["indicators"]["quote"][0]
reg = {p["date"]: p["value"] for p in ser["market_regime"]}
candles, last = [], None
for k, ts in enumerate(y["timestamp"]):
    d = datetime.datetime.utcfromtimestamp(ts).strftime("%Y-%m-%d")
    for dd in sorted(reg):
        if dd <= d: last = reg[dd]
    if d < START or d > END or q["close"][k] is None: continue
    candles.append([d] + [round(q[f][k], 2) for f in ("open", "high", "low", "close")] + [last, band(last)])

def spark(id_, n=64):
    vals = [p["value"] for p in ser[id_] if p["date"] <= END][-250:]
    step = max(1, len(vals) // n)
    vals = vals[::step][-n:]
    lo, hi = min(vals), max(vals)
    return [round((v - lo) / (hi - lo or 1), 3) for v in vals]

TILES = [  # (id, name, kind, points on 2026-11-20, sparkline series)
    ("vix", "VIX", "ind", 3.0, "vix"), ("cnn_fear_greed_index", "Fear & Greed", "ind", 2.0, "cnn_fear_greed_index"),
    ("sp500_rsi", "S&P 500 RSI", "ind", 1.4, "sp500_rsi"), ("sp500_pe_ratio", "S&P 500 PE", "ind", 1.2, "sp500_pe_ratio"),
    ("nasdaq100_above_20d_ma", "NDX breadth", "ind", 1.0, "nasdaq100_above_20d_ma"), ("cnn_put_call_options", "Put/Call", "ind", 0, "cnn_put_call_options"),
    ("us_high_yield_spread", "HY OAS", "ind", 0, "us_high_yield_spread"), ("yc_10y_2y", "10Y–2Y curve", "ind", 0, "yc_10y_2y"),
    ("nasdaq100_pe_ratio", "Nasdaq 100 PE", "ind", 0, "nasdaq100_pe_ratio"), ("cboe_skew", "CBOE SKEW", "ind", 0, "cboe_skew"),
    ("stress_rates", "Rate shock", "stress", 0, "real_yield_10y"), ("stress_move", "MOVE", "stress", 0, "move_index"),
    ("stress_hy", "HY widening", "stress", -0.75, "us_high_yield_spread"), ("stress_nfci", "NFCI", "stress", 0, "nfci"),
    ("stress_skew", "SKEW hedging", "stress", 0, "cboe_skew"), ("stress_narrow", "Narrow market", "stress", 0, "sp500_above_50d_ma"),
]
tiles = [{"id": i, "name": n, "kind": k, "pts": p, "spark": spark(s)} for i, n, k, p, s in TILES]
out = os.path.join(os.path.dirname(os.path.abspath(__file__)), "assets", "data.js")
open(out, "w").write("window.PROMO_DATA = " + json.dumps({"candles": candles, "tiles": tiles}, separators=(",", ":")) + ";\n")
print(len(candles), "candles", candles[0][0], "→", candles[-1][0], "| last score", candles[-1][5])
for d in ("2026-03-27", "2026-03-30", "2026-09-30", "2026-10-06", "2026-11-19", "2026-11-20"):
    print(d, [c[1:] for c in candles if c[0] == d])
