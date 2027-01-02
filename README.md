# kiwiboard

**A fresh cut of the market.** kiwiboard turns public market data into one
transparent score for timing risk and opportunity in US equities, with the
evidence behind every point of it. It runs in any browser and installs on
your phone as an app. Formerly *Poor Trader Dashboard*.

**Live: [poortrader.com](https://poortrader.com/)**

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/desktop-dark.png">
  <img src="docs/screenshots/desktop-light.png" alt="kiwiboard on a desktop: the Market page with Market Timing for the S&amp;P 500, Nasdaq 100 and Dow 30, the Regime History chart, the Market Regime card, Key Indicators and Regime Drivers" width="100%">
</picture>

## On your phone

kiwiboard is a progressive web app. Open [poortrader.com](https://poortrader.com/)
on your phone, add it to your home screen, and it opens full screen like any
other app.

<table>
  <tr>
    <td width="25%"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/phone-market-dark.png"><img src="docs/screenshots/phone-market-light.png" alt="Market tab on a phone: Market Timing first, then the regime card" width="100%"></picture></td>
    <td width="25%"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/phone-watchlist-dark.png"><img src="docs/screenshots/phone-watchlist-light.png" alt="Watchlist tab on a phone: each stock with its buy, stop and target prices, and a chart that draws them over your own indicators" width="100%"></picture></td>
    <td width="25%"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/phone-global-dark.png"><img src="docs/screenshots/phone-global-light.png" alt="Global tab on a phone: world map of major indices and the index table" width="100%"></picture></td>
    <td width="25%"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/phone-signals-dark.png"><img src="docs/screenshots/phone-signals-light.png" alt="Signals tab on a phone: a stock's trade plan, its chart with a fixed set of technicals, and how many of them point up" width="100%"></picture></td>
  </tr>
  <tr>
    <td align="center"><b>Market</b><br><sup>Timing first, then the regime</sup></td>
    <td align="center"><b>Watchlist</b><br><sup>Your stocks, each with a plan</sup></td>
    <td align="center"><b>Global</b><br><sup>Indexes, futures and crypto</sup></td>
    <td align="center"><b>Signals</b><br><sup>Setups, plans and technicals</sup></td>
  </tr>
</table>

- **Install it.** On iPhone or iPad, open the site in Safari, tap Share, then
  *Add to Home Screen*. On Android, and in desktop Chrome or Edge, use the
  install icon in the header. The home-screen icon matches your light or dark
  mode.
- **Made for one thumb.** The tabs sit in a bottom bar (Market, Watchlist,
  Global, News, Signals), the regime score rides in the header, and charts use
  sparse axes and a zoom bar wide enough to drag.
- **Details on demand.** Explanations, long lists and secondary columns fold
  behind a tap, so every screen starts with the numbers.
- **Alerts.** Turn on notifications and kiwiboard tells you when the market
  regime moves into a new band, for example "Regime: Buy (+4.7)". You choose
  the bands; Neutral and Caution are off by default. Two more are yours to
  switch on: "NVDA: buy point hit" when a setup on your watchlist triggers
  during the session, and a summary after the close with the regime, the
  setups on your list and its next earnings. What falls into your quiet hours
  is sent afterwards. On iPhone and iPad, notifications need iOS 16.4 or later
  and the home-screen app.
- **Notifications.** The bell at the top counts the new ones and lists the last
  90 days on every device you sign in on, also where push is off. Show one
  kind, open what an alert is about, delete one or all.
- **Thumbs up, thumbs down.** On the regime, on a stock's setup, on what the
  market scan picked and on the alerts about them: was it a good call? They
  are kept to improve the rules with later.
- **Your own watchlist.** Signed out, the Watchlist tab shows the default
  watchlist (the site owner's list). Sign in with Google to keep your own list
  that follows you between phone and desktop. Add stocks by ticker or by company
  name ("apple" finds AAPL; the best-known ones also by their Chinese, Korean or
  Japanese name: 苹果, 애플, アップル), or import a list from TradingView or a CSV
  file.
- **Your settings.** Light or dark, green or red for rising prices, your own
  time or New York's, the page the site opens on, and the account size and
  risk for the Trade Plan. Signed in, they are the same on every device.

Everything except a personal watchlist and alerts works without signing in.

## Signal track record

Calls are logged with their date, so the model can be checked against what
the market did next. Newest first. The scores are the current model (v2,
live since 2026-11-28). Dates before that are v2 replayed on the stored
end-of-day readings, the same numbers the Market Regime chart shows.

### 2026-11-20 · Bottom call · Score +7.85 · Regime Buy

VIX 35.9 (+3.0) · F&G 19 (+2.0) · RSI 24.7 (+1.4) · S&P 500 PE 23.6× (+1.2) · NDX breadth 14% (+1.0) · HY widening +92 bp (−0.75)

**Buy +8.60 / Risk −0.75 → +7.85.** Volatility, fear, momentum, breadth and
valuation were all at buy levels. Credit stress counted half, because the
buy side was above +4.5.

So far: the S&P 500 closed at 6,910.39 that day, its lowest close since
2026-04-13 and 11.6% below its 2026-10-06 high. On 2026-11-27 it was 5.6%
above the signal-day close. Too early to grade.

### 2026-09-30 · Top call · Score −6.20 · Regime Risk

Real 10Y yield +0.47 pp in 20 days (−2.0) · HY +43 bp in 20 days (−1.5) · MOVE 110 (−1.0) · Narrow market: near the high with 21% of members above the 50-day MA (−1.0) · NDX 100 PE 30.1× (−0.7)

**Buy 0.00 / Risk −6.20 → −6.20.** Rates, credit and bond volatility were
all under stress while the index rose on a narrowing handful of stocks.
The score stayed in Risk through 2026-10-06.

Outcome: the S&P 500 closed at 7,651.54 that day. It rose another 2.2% to
its 2026 high of 7,818.93 on 2026-10-06, the last day of the Risk reading,
then fell 11.6% to 6,910.39 by 2026-11-20.

### 2026-03-27 · Bottom call · Score +4.50 · Regime Buy

F&G 8 (+3.0) · VIX 31.1 (+3.0) · NDX breadth 10% (+1.0) · RSI 28.7 (+0.7) · NDX 100 PE 30.0× (−0.7) · Yield curve +0.56% (−1.0) · Rate shock, MOVE, NFCI (−1.5)

**Buy +7.70 / Risk −3.20 → +4.50.** Fear at capitulation, VIX above 30 and
a broad selloff. Stress inputs counted half, because the buy side was above
+4.5.

Outcome: the S&P 500 closed at 6,368.85 that day. The next session was its
lowest close of 2026 (6,343.72, 0.4% lower). It was 12.1% higher a month
later, 18.8% higher two months later, and 22.8% higher at its 2026-10-06
high.

<sub>Outcomes use S&P 500 daily closes from Yahoo Finance. The replays use the
Nasdaq 100 breadth computed from member closes. The old score (v1) read
+8.60 on 2026-11-20, +6.40 on 2026-03-30 with the since-retired AAII input,
and Neutral before the October top.</sub>

## Why kiwiboard

Most market dashboards either bury you in unrelated charts or hand you a
black-box score. kiwiboard turns public market data into a decision framework
you can check:

- **Decision support, not automation.** The Poor2Rich score says whether the
  market looks closer to a bottom (buy, accumulate) or a top (take profit,
  drawdown risk). The decision stays yours.
- **A focused indicator set.** A small group of indicators with strong
  historical links to major US equity tops and bottoms, rather than every
  metric available.
- **Every input is auditable.** Each point of the score is itemised on
  screen, every indicator is plotted against the lines the score uses, and
  every threshold was calibrated against the major US equity tops and
  bottoms since 2000.
- **Context next to the score.** Watchlist, global indices, big-move markers
  and news sit beside the model, so you can see whether a signal matches what
  the market is doing.
- **Free and fast.** Served from the edge, refreshed every 30 minutes, and no
  sign-in needed for the market data.

> A **Top** reading is treated as a *sell / take-profit* signal and a
> **Bottom** reading as a *buy / accumulate* signal. The thresholds come from
> the historical extremes around major US equity tops and bottoms since 2000;
> hover over a status in Key Indicators to see its numbers.

## The tabs

### Market
The home page. The top line says whether US markets are open and when they open
next in your own time zone, holidays and early closes included. It shows:
- **Market Timing** first: a verdict on the S&P 500, Nasdaq 100 and Dow 30
  (through SPY, QQQ and DIA) in one word, such as Constructive or Mixed, and
  the reason under it, from where the price stands against its 8/21/50-day
  EMAs;
- the **Market Regime** card, with the live score, its band and the buy and
  risk points. It weighs sentiment and valuation, not the trend, so it can read
  Cautious Buy while Market Timing reads Risk-Off; the card says so when the
  two disagree;
- the trend chart, which opens on the regime's daily history since May 2025;
- **Key Indicators**, which lists the regime score first, then the ten scored
  indicators and the six stress series, each with its current status (hover
  over it for the rule). Tap a row to chart it, from one week to all history,
  against the lines the score uses. A rule that tracks a change gets a moving
  "Top trigger" line;
- **Regime Drivers**, the points each input adds right now, one line each.

### Watchlist
Your stocks and your own chart, nothing else.
- **The list** has two views. *Overview* shows each stock's price, its change
  over a day, a week and a month, relative volume, ADR and RSI. *Plan* shows
  where to buy, the stop, both targets and how far the price is from the buy
  price. Sort by any column that has arrows, drag rows to reorder, and add
  stocks by ticker or company name; new ones go on top. Tap a row to chart it.
- **The chart is yours to set up.** Pick from 38 indicators: any number on the
  price (EMA, MA, Bollinger Bands, Supertrend, VWAP and more) and up to six
  below it (volume, RSI, MACD, KDJ, ATR, relative strength against the S&P 500
  and more). Each takes your own periods, such as EMA 13 and 34, and your own
  colours. The strip under the chart turns the ones on your list on and off;
  *Indicators* opens the list itself. The trade plan is on from the start, and
  your drawings show here too. Signed in, your choice is the same on every
  device.
- **Candles** of a day, a week, a month, a quarter or a year at a tap, and of
  5 minutes to 4 hours in the menu beside them. The prices and readings of the
  candle you point at show on the chart.

### Global
- A world map of 15 major indexes coloured by the day's move, and a table of
  their changes over a day, a week, a month and a year.
- **Futures & Crypto** with 1W / 1M / 3M / 1Y changes. It starts with Bitcoin,
  gold and silver; add any crypto or futures contract by name or symbol
  ("eth", "crude oil", "ES").
- Tap any of them for its chart, from one month to all history, with the
  biggest moves marked. For the US indexes each comes with a headline that
  says what moved the market that day; tap a day for more.

### News
- **Market Headlines**, the general market news. Stories about markets come
  first; the rest only fill the list when there are too few.
- **Watchlist News**, the latest story on each stock of your list, newest
  first.
- **Earnings** for the next six weeks: the stocks on your list, or the whole
  S&P 500 and Nasdaq 100, with the date, the time of day and the EPS and
  revenue estimates.
- Tap a stock in either list for its chart and the recent news about it.

### Signals
What to trade next, and how the earlier calls turned out. Tap a name anywhere
on the page to chart it; the arrows on the chart (or the up and down keys) then
go on through the list you tapped it in, and on a phone a link on the chart
takes you back to your place in that list. Global and News work the same way.
- **The chart** here is the same set of technicals for every stock: its trade
  plan with the buy price, a structural stop (the signal day's low, or the buy
  price less one ATR, at most 7–8% away) and the +2R / +3R / +5R levels, the
  bases the scan found, the next earnings date, EMA 8/21/50, MA 200, volume,
  relative strength against the S&P 500, MACD and RSI. The buy price is a
  setup's or a base's; a stock with neither gets the high of the last 20
  sessions, a level to plan with that scores nothing and sends no alert.
- **Technicals**, under the chart, reads 24 daily numbers in four groups
  (trend, momentum, strength against the S&P 500, range and volume) and counts
  how many point up and how many down.
- **Trade Plan** lists the next session's setups with the buy price, the stop
  and a share count for the risk you set: the ones on your watchlist and the
  ones the Market Scan found (marked with a green dot). An "E" with a date
  marks a stock that reports earnings within three weeks, in amber within one:
  a report can open a stock far past its stop. Outside the S&P 500 and
  Nasdaq 100 only IPO bases count: other setups there had no edge in the
  backtest. When two or more of the regime's stress inputs fire, pullback
  setups are paused (they lost money in stressed markets).
- **Today's Special Focus** ranks the stocks with a daily setup or a base that
  held an edge in a 2018–2026 backtest of ~600 liquid US stocks: an EP gap
  (8%+ gap on 3× volume that holds), a tight pullback after a fast run, a
  quiet pullback to the rising 21-day EMA, an IPO base (a young stock
  pausing on light volume just under the high of its first week), and daily
  high tight flag, cup and cup-and-handle bases near their pivot. A name that
  makes the list ranks higher if it also passes the Leaders (+2) or Momentum
  (+1) screen below. Volume surges, trend and relative strength show as tags
  but add no points (they only helped in hindsight).
- **Market Scan** runs the same rules after each US close on every S&P 500
  and Nasdaq 100 stock plus every US stock with a $500M market cap trading
  $20M a day (about 2,100 names); it is the same for everyone. A stock whose
  daily range averaged less than 1% over the last 10 sessions is left out:
  most of those are being bought and only wait at the offer price. The setups
  it finds go to the Trade Plan, and it has three lists of its own:
  - *Leaders*: $10B+ stocks trading $500M and 3M shares a day, up 20%+ in
    three months, RSI(12) above 55 and above the 21-day EMA.
  - *Momentum*: $500M+ stocks at $2+ trading $50M and 1M shares a day
    (0.5% of their shares), RSI(12) above 60, above the 50-day SMA and the
    21-day EMA.
  - *Themes*: industries where four or more stocks, and a quarter of the
    industry's liquid names, pass Momentum at once, with the change over 10
    sessions; tap one for its names. Above it, the momentum breadth: the
    share of liquid stocks in a momentum uptrend, now and 10 sessions ago.

  The lists show which stocks are in play; the buy point still comes from
  a setup. Leaders and Momentum list each stock's industry, 3-month change,
  RSI, ADR and dollar volume (a higher ADR moves faster, for better and
  worse). Tap a row to chart it. If a scan is missed, it shows "Scan stale".
- **Signal Record** logs every buy point of the Trade Plan, from the default
  watchlist and from the Market Scan (marked with a green dot), but not the
  pullbacks paused by market stress, nor a stock that is already held. Each
  is graded after the close with the backtest's two exits (+3R target, or a
  21 EMA trail), so it is a live record with no survivorship bias. An EP gap
  from the scan counts as bought only when a later session breaks the gap
  day's high, since the scan runs after the close. The table shows the last
  20 that were bought; the numbers above it cover them all.
- At the bottom: a glossary, how the regime score is built, and the readings
  at every major US equity top and bottom since 2000.

### The chart page
Any stock, ETF, index, crypto or futures contract has a full-screen chart with
its own link, such as [poortrader.com/#chart/NVDA](https://poortrader.com/#chart/NVDA).
Open one from the search box in the header (press `/`, then type a ticker or a
name), or with *Full chart* on the Watchlist, Signals, Global and News charts.
- Candles from 5 minutes to a year each, the indicators you set up on the
  Watchlist chart, and a logarithmic scale. The arrows step through the list
  you came from, or your watchlist.
- Eight drawing tools: trend line, ray, horizontal line, channel, Fibonacci
  retracement, rectangle, price range and text. Points snap to a candle's
  open, high, low or close, and a drawing stays on its dates and prices when
  you change the timeframe.
- Drawings are saved as you make them: on your device, or in your account when
  you're signed in, so they follow you between phone and desktop.

## Tracked Indicators

| Indicator | Why it matters |
|---|---|
| **US High Yield Option-Adjusted Spread (HY OAS)** | Cleanest credit-stress signal — credit usually moves before equities. |
| **CNN Fear & Greed Index** | Composite of seven sub-indicators of risk appetite. |
| **Put/Call Ratio (5-Day Average)** | Options positioning and hedging pressure. |
| **S&P 500 Price-to-Earnings (PE) Ratio** | Broad market valuation anchor. |
| **Nasdaq 100 PE Ratio** | Growth / tech valuation. |
| **S&P 500 RSI(14)** (Wilder smoothing) | Price momentum, overbought / oversold. |
| **Nasdaq 100 % Above 20-Day MA** | Short-term breadth thrust / capitulation. |
| **S&P 500 VIX** | Implied volatility / risk aversion. |
| **CBOE SKEW** | Institutional tail-risk hedging. |
| **10Y–2Y Treasury Yield Curve** | Late-cycle top window, armed only within two years of an inversion. |

The six stress series feed the stress inputs below:

| Series | Why it matters |
|---|---|
| **10Y Real Yield (TIPS) and 10Y Treasury Yield** | A fast rise in yields (a rate shock) has led drawdowns. |
| **MOVE Index** | Bond-market volatility. |
| **Chicago Fed NFCI** | Financial conditions tightening. |
| **S&P 500 % Above 50-Day MA** and **S&P 500 vs 52-Week High** | A narrow market: the index near its high while most members lag. |

All values come from public sources (FRED, Yahoo Finance, CNN dataviz,
LongtermTrends, WorldPERatio). Nasdaq 100 and S&P 500 breadth are computed
from the members' daily closes after each US close. Each reading is
timestamped, stored in D1, and drawn on the front end with the top and bottom
lines the score uses today.
Rules that track a change rather than a level (HY widening, the yield rate
shock, NFCI) get a moving "Top trigger" line, so a reading is a top exactly
where it crosses that line. A reading that stops updating is marked stale
and left out of the score.

## The Poor2Rich Algorithm

The Poor2Rich algorithm produces a single signed score that classifies the
market into one of seven regimes, from **Strong Buy** to **Strong Risk**, and
explains itself with a per-input contribution breakdown. Version 2 (live
since 2026-11-28) scores the risk side on stress building instead of greed
levels.

### Formula

```
score = Σᵢ tier(xᵢ) × wᵢ  −  Σⱼ sⱼ × wⱼ
```

* `xᵢ` — the latest reading of indicator *i*
* `tier(xᵢ)` — a signed extremeness tier in `{-3, -2, -1, 0, +1, +2, +3}`,
  derived from how extreme the value is vs. its historical top/bottom
  thresholds (e.g. RSI < 25 = +2, F&G ≥ 85 = −2).
* `sⱼ` — stress input *j* firing at its first or second tier (`1` or `2`).
* `wᵢ`, `wⱼ` — quality weights reflecting how reliably each input has marked
  tops/bottoms historically.

Positive contributions push the score toward a **buy / bottom** bias;
negative contributions push toward a **top / risk** bias. Stress counts half
once the buy side reaches +4.5, so a panic low still reads as a buy.

### Indicator Weights

| Weight | Indicator | Rationale |
|---|---|---|
| 1.5 | VIX | Fear spikes (> 25). |
| 1.5 | HY OAS | Credit stress (≥ 4%). |
| 1.2 | S&P 500 PE | Valuation anchor. |
| 1.0 | CNN Fear & Greed | Composite sentiment. |
| 1.0 | Put/Call (5d) | Options-flow sentiment. |
| 1.0 | NDX > 20d MA | Washouts (< 20%). |
| 1.0 | 10Y–2Y Curve | Macro late-cycle. |
| 0.7 | S&P 500 RSI | Oversold (< 30). |
| 0.7 | NDX 100 PE | Less standard. |
| 0.6 | CBOE SKEW | Low hedging (≤ 135). |

Low VIX, high RSI, strong breadth and tight credit spreads no longer count
as tops: in tests back to 1990 they came *before* calmer markets, not
drawdowns. What did lead drawdowns was stress building, scored below.

### Stress Inputs

| Weight | Input | 1st / 2nd tier |
|---|---|---|
| 1.0 | Rate shock | Real 10Y +0.25 / +0.40 pp, or 10Y +0.40 / +0.60 pp, in 20 days |
| 1.0 | MOVE (bond volatility) | ≥ 110 / ≥ 130 |
| 1.5 | HY widening | +40 / +75 bp in 20 days, or +60 / +100 bp over the 60-day low |
| 1.0 | NFCI (financial conditions) | +0.05 / +0.10 in 4 weeks |
| 0.8 | CBOE SKEW | ≥ 150 / ≥ 160 |
| 1.0 | Narrow market | S&P 500 within 2% of its high, under 55% of members above the 50-day MA |

Replayed on 2026, this version read **Risk (−5.2)** on 2026-10-02, a week
before the October top, where the old score read Neutral, and still read
**Buy** at the November low. Details and the backtests:
`docs/algorithm-v2-plan.md` and `research/backtest/`.

### Regime Bands

| Band | Range |
|---|---|
| Strong Buy | ≥ +9.0 |
| Buy | +4.5 to +9.0 |
| Cautious Buy | +1.5 to +4.5 |
| Neutral | −1.5 to +1.5 |
| Caution | −4.5 to −1.5 |
| Risk | −9.0 to −4.5 |
| Strong Risk | ≤ −9.0 |

The regime card shows the active band, the buy and risk points, and which
inputs drove each side. The score is also stored once a day (`market_regime`),
so its history can be charted. Days before 2026-11-28 were filled by
replaying this model on the stored readings
(`research/backtest/regime_history.cjs`).

## Platform

- **Accounts.** Sign in with Google to keep your own watchlist, drawings,
  settings and alerts. *Sign out* ends this device only; *Sign out
  everywhere*, in Settings, ends every device and stops their alerts. Settings
  also lists the devices that get alerts, imports and exports the watchlist,
  and deletes the account. An iPhone icon that is added again counts as a new
  device; the old one is taken off the list after 14 days.
- **Languages.** English, Simplified Chinese (简体中文), Traditional Chinese
  (繁體中文, in the words used in Taiwan), Korean (한국어), Japanese (日本語) and
  Spanish (Español), picked in the header, signed in or not, or at the top of
  Settings. Signed in, the choice goes with the account. A first visit follows
  the browser's language. Alerts arrive in the same language. Company names,
  headlines, the privacy policy and the terms stay in English.
- **When the data service is down.** Each page keeps the last answers it got,
  so it shows the last data with its time, tries again by itself and has a
  *Try again* button.
- **Fresh data.** A Cloudflare cron pulls every source every 30 minutes and
  writes a heartbeat, so *Updated* always shows the latest run. A page asks
  only for its own data, when it opens and again once that is five minutes
  old. The **Update** link pulls fresh data on demand (rate-limited).
- **Phone app.** Installable as a PWA. A small service worker makes the site
  installable, shows the last page when you're offline and delivers
  notifications; it never caches market data.
- **Regime alerts.** Sent from the Worker with Web Push. A band has to hold
  for two refreshes in a row before it's announced, and the same band isn't
  announced twice within 12 hours.
- **Buy-point alerts.** While the US market is open, today's forming bar is
  checked every 30 minutes for a buy-stop (tight pullback, 21 EMA pullback,
  base breakout) whose trigger has been crossed, or an EP gap forming (buy
  near the close). The refresh checks the default watchlist, a cron of its own
  the other stocks on users' lists. Each one is sent once, only to users who
  turned buy points on and have the stock on their list.
- **After-close summary.** At 18:45 in New York: the S&P 500's day, the
  regime, and the setups and next-session earnings on the user's list.
- **Daily self-check.** When a source fails, the site goes on with the last
  good data. So once a day, in the evening in New York, the Worker looks for
  what has had nothing new for too long (the market scan, each indicator, the
  regime, the watchlist, futures and crypto, news, the summary) and sends the
  admin, nobody else, a notification. The workflow of the market scan looks at
  the site from outside and fails when it or the Worker has stopped: GitHub
  sends an e-mail then.
- **Quiet hours.** Every alert is first written into the user's log and sent
  from there, so what falls into quiet hours waits until they end. The bell
  lists the same log. An alert read there first isn't pushed any more.
- **Ratings.** Thumbs on the two models go to a table each in Supabase:
  `regime_ratings` (by day and band) and `stock_ratings` (by stock, day and
  what picked it: a setup, a base, or the scan's Leaders and Momentum lists).
  Each keeps the numbers of that moment and the version of the rules (`RULES`
  in `analysis.ts`, `version` of the regime). Nothing reads them yet.
- **Market scan.** A GitHub Actions job runs after each US close (21:40 UTC
  on weekdays, with a retry at 23:50). It bundles the Worker's own rules with
  esbuild, takes the stocks from Yahoo's screener (market cap, shares and
  average volume for every US listing), fetches two years of daily bars for
  about 2,100 of them, and writes the setups, screens, themes and market
  caps to D1 through the Cloudflare API (the Worker reads the caps to run
  the screens on watchlist names). A scan that reaches less than 90% of the
  list is not saved; if the screener fails, it rescans the last list.
- **Optional accounts.** Google sign-in through Supabase. Personal watchlists,
  chart drawings, settings and alerts are stored in Supabase behind row-level
  security, and deleting your account in Settings deletes them too.
- **No missing days.** For hours at a time Yahoo's daily prices can lack the
  previous session, which turns a 1-day change into a 2-day one. The Worker
  notices the gap and rebuilds that session from 30-minute bars and the
  official daily change (its volume is an estimate until Yahoo has it).
- **No plan from half an answer.** Yahoo sometimes turns a request away. The
  refusal isn't kept: the Worker asks once more on Yahoo's other host, and a
  stock whose two years of daily prices don't come back whole gets no buy
  price, instead of one worked out from fewer.
- **Open JSON API.** The public screens are backed by no-auth endpoints, so
  you can build your own bots, alerts or dashboards on top (see API).
- **Free tiers.** Cloudflare Workers, Pages and D1, plus Supabase.

## Architecture

```
                  every 30 min (cron)
  ┌──────────────┐ ───────────────▶ FRED · Yahoo · CNN · LongtermTrends · Finnhub …
  │  Cloudflare  │
  │    Worker    │ ── D1 (SQLite): observations, market_overview, watchlist,
  │ (TypeScript) │    watchlist_metrics, signal_log, market_scan, news_cache,
  └──────┬───────┘    kv_store
         │         ── Web Push (VAPID) ──▶ phones and browsers
         │ /api/* JSON
         ▼
  ┌──────────────┐     Google sign-in, personal watchlists, chart drawings,
  │  Pages PWA   │ ──▶ settings and alerts (Supabase, row-level security)
  └──────────────┘

  ┌──────────────┐     after each US close: the Worker's rules on ~2,100 stocks,
  │GitHub Actions│ ──▶ setups, screens and themes written to D1 (market_scan,
  └──────────────┘    signal_log, kv_store)
```

* **Frontend:** `cloudflare/pages/` — a single `index.html` (Chart.js for
  indicator history, ECharts for the map and stock / index charts,
  [KLineChart](https://github.com/klinecharts/KLineChart) for the candles),
  the privacy policy and terms, the service worker `sw.js`, web app manifests
  and icons. The page is written in English; `lang/` has a file for each other
  language, with its words under the English ones. To add one, copy
  `lang/zh.js`, give it a line in `kbLang` at the top of `index.html`, and for
  alerts add it to `cloudflare/worker/src/lib/push-lang.ts`. What a file
  doesn't have stays English. `lib/` has copies of the libraries, the font and
  the countries of the map, so the page opens where other file servers can't be
  reached. Browsers keep them for good: a newer version comes under a new name,
  with its address and its fingerprint (`openssl dgst -sha384 -binary FILE |
  openssl base64 -A`) changed in `index.html`, and the old file stays for a
  while for pages that are still open.
* **Backend:** `cloudflare/worker/` (Cloudflare Worker + D1). Schema:
  `cloudflare/schema.sql`.
* **Accounts and alerts:** `supabase/schema.sql`.
* **Market scan:** `cloudflare/scan/market-scan.ts`, run by
  `.github/workflows/market-scan.yml`.

## Running Locally

### Prerequisites

* Node 18+
* `npx wrangler` (or `npm i -g wrangler`)
* A Cloudflare account with D1 access (the free tier is enough)

### Worker (API)

```bash
cd cloudflare/worker
npm install

# First time: create the D1 database, paste the returned database_id into
# wrangler.toml, then apply the schema
npx wrangler d1 create poor-trader-db
npx wrangler d1 execute poor-trader-db --remote --file=../schema.sql

# Optional data keys (leave unset if you don't have them)
npx wrangler secret put FINNHUB_KEY    # stock, map and market news
npx wrangler secret put FRED_API_KEY   # HY OAS and the 10Y–2Y curve

npx wrangler dev       # local API on http://localhost:8787
npx wrangler deploy    # deploy
```

`routes` in `wrangler.toml` gives the Worker its address, `api.poortrader.com`
here. Put your own domain there, or delete the line to use the `workers.dev`
address Cloudflare gives every Worker.

### Pages (frontend)

Point `window.API_BASE` (near the top of `cloudflare/pages/index.html`) at your
Worker, then deploy from `cloudflare/worker`:

```bash
npx wrangler pages deploy ../pages --project-name <your-pages-project>
```

### Sign-in and alerts (optional)

1. Create a Supabase project, turn on the Google provider and run
   `supabase/schema.sql`.
2. Put the project URL and publishable key in `wrangler.toml`
   (`SUPABASE_URL`, `SUPABASE_ANON_KEY`) and in `index.html`
   (`window.SUPABASE_URL`, `window.SUPABASE_ANON_KEY`).
3. Generate a VAPID key pair. The public key goes in `VAPID_PUBLIC_KEY` (in
   both `wrangler.toml` and `index.html`); the rest are secrets:

   ```bash
   npx wrangler secret put VAPID_PRIVATE_KEY
   npx wrangler secret put SUPABASE_SECRET_KEY
   npx wrangler secret put ADMIN_EMAILS     # who may edit the default watchlist
   ```

4. `PUSH_ENABLED = "true"` in `wrangler.toml` turns sending on. Run
   `supabase/schema.sql` again after updates (it is idempotent). Without
   section 7 drawings stay on the device; without section 8 so do settings,
   and buy points come from the default watchlist for everybody; without
   section 9 the bell lists alerts, but none can be marked as read, deleted or
   rated.

### Cron Schedule

Defined in `cloudflare/worker/wrangler.toml`:

```toml
[triggers]
crons = ["*/30 * * * *", "10 21,22,23 * * MON-FRI", "15,45 * * * *"]
```

Cloudflare numbers weekdays from 1 = Sunday, so weekdays are written `MON-FRI`
(`1-5` would run Sunday to Thursday).

- **Every 30 minutes:** indicators (VIX, SKEW, RSI, MOVE and the S&P 500's
  distance from its high in two Yahoo requests; FRED series at most every 6
  hours), market rows, the default watchlist and its signal log, then the
  regime score and its push alerts. Each run logs its outbound requests
  against the free plan's 50.
- **After the US close (21:10, 22:10, 23:10 UTC, weekdays):** Nasdaq 100
  breadth at the first run and S&P 500 breadth at the second (each is heavy,
  so they run apart), with the third run retrying whichever failed. Each run
  also starts the market scan on GitHub if that close isn't scanned yet
  (needs the Worker secret `GH_DISPATCH_TOKEN`).
- **At 15 and 45 minutes past:** alerts on the stocks that are only on users'
  own lists (scored after the close, compared with their buy-stops while the
  market is open), the after-close summary, and what waited for quiet hours to
  end. It is a cron of its own because each run may make 50 requests. The
  first run after midnight UTC also does the daily self-check
  (`lib/site-check.ts`).
- **GitHub Actions (21:40 UTC on weekdays, retry at 23:50):** the market
  scan, and a look at the site from outside (`cloudflare/scan/site-check.mjs`).
  It can also be run by hand under Actions → Market scan. GitHub turns
  scheduled workflows off after 60 days without commits; the page then says
  "Scan stale".

## API

At `https://api.poortrader.com`.

| Endpoint | Description |
|---|---|
| `GET /api/latest` | Latest value per indicator with top/bottom flags: the Market Regime row first, then the ten scored indicators and the six stress series. |
| `GET /api/alerts` | Bull/bear rule result per indicator. |
| `GET /api/regime` | Poor2Rich score, band, per-indicator contributions and the stress inputs. |
| `GET /api/signal-log` | The last 20 signals that were bought (default watchlist and Market Scan), graded, and the record of all. |
| `GET /api/market-scan` | The latest Market Scan: `rows` (setups with buy, stop, risk and score), `screens` (Leaders and Momentum names with industry, 3-month change, RSI, ADR and dollar volume), `themes` (industries and the momentum breadth), and `stale` once two sessions pass without a scan. |
| `GET /api/indicator-history?indicator_id=…&days=…` | History of one indicator, the stress series, or `market_regime` (the daily score, kept since 2025-05-01). |
| `GET /api/market-overview?symbols=AAPL,MSFT&assets=ETH-USD,CL=F` | Latest close plus 1W/1M/3M/1Y for indices, futures, crypto and stocks. |
| `GET /api/market-news` | General market headlines, stories about markets first (Finnhub, with Yahoo Finance as a fallback). |
| `GET /api/stock-detail?symbol=…&range=1y` | Price history plus recent news (for stocks, company news that names the stock; for crypto and futures, Yahoo Finance's). |
| `GET /api/world-indices` | Major world indexes with their 1D / 1W / 1M / 1Y changes and headlines. |
| `GET /api/list-news?symbols=NVDA,AAPL` | The latest story on each stock of a list; `pending` counts the ones still being fetched. |
| `GET /api/earnings?symbols=NVDA,AAPL` | Earnings dates of the next weeks for those stocks and the S&P 500 and Nasdaq 100 members, with the EPS and revenue estimates. |
| `GET /api/index-history?symbol=…&range=…` | Index history with its significant moves; for the US indexes, up to three headlines on each of those days. |
| `GET /api/market-timing` | SPY, QQQ and DIA against their 8/21/50-day EMAs. |
| `GET /api/watchlist` | The default watchlist with scores; `?symbols=…` scores any list. |
| `GET /api/stock-analysis?symbol=…&tf=d1y` | One stock's trade plan, metrics and detected bases, with its bars. |
| `GET /api/bars?symbol=…&tf=1d` | Candles for the charts: any Yahoo symbol, `tf` = `5m`, `15m`, `30m`, `1h`, `1d`, `1w` or `1m`. |
| `GET /api/symbol-search?q=…` | Ticker and company-name lookup (US stocks and ETFs first); `&kind=assets` searches crypto and futures, `&kind=all` everything with a chart. |
| `GET /api/symbol-check?symbols=NVDA,BRK.B` | Which of up to 100 symbols exist, with the spelling used here and the name (for the watchlist import). |
| `GET /api/status` | Heartbeat, the last daily self-check (`check`: what was late, and whether an admin could be told) and which data keys are configured. |
| `POST /api/refresh` | Out-of-cycle data refresh (rate-limited per IP). |

Signed-in endpoints take the Supabase access token: `GET /api/me`,
`POST /api/push/test` and `DELETE /api/account`. Editing the default watchlist
(`POST` / `DELETE /api/watchlist`, `POST /api/watchlist/reorder`,
`POST /api/watchlist/refresh`) is limited to `ADMIN_EMAILS`.

## Configuration

| Name | Kind | Purpose |
|---|---|---|
| `FRED_API_KEY` | secret | HY OAS and the 10Y–2Y yield curve from FRED. |
| `FINNHUB_KEY` | secret | Stock, map and market news, and the earnings dates. Free key at https://finnhub.io/register. |
| `SUPABASE_URL`, `SUPABASE_ANON_KEY` | vars | Google sign-in (both values are public). |
| `SUPABASE_SECRET_KEY` | secret | Lets the Worker read who wants which alerts, log what it sends and delete accounts. |
| `VAPID_PUBLIC_KEY`, `VAPID_SUBJECT` | vars | Web Push identity. |
| `VAPID_PRIVATE_KEY` | secret | Signs push messages. |
| `PUSH_ENABLED` | var | `"true"` sends the alerts; with anything else nothing is sent. |
| `ADMIN_EMAILS` | secret | Accounts allowed to edit the default watchlist (the site owner's list that visitors see). The daily self-check tells them what isn't updated, once they have opened the site signed in. |
| `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_D1_TOKEN` | GitHub Actions secrets | The market scan's access to D1 (the token has only Account · D1 · Edit). |

## History

kiwiboard continues **Poor Trader Dashboard** ("I trade therefore I poor.").
This repository keeps its stars, forks and full commit history. The last Poor
Trader Dashboard code is also kept as it was in
[poor-trader-dashboard-backup](https://github.com/WENHA0ZHANG/poor-trader-dashboard-backup).

## Disclaimer

This is a research / hobby project, for information only and not investment
advice. The regime score, the setups and the alerts are *early-warning gauges*,
**not** trading orders. Always combine them with position sizing and risk
controls. See the site's [terms](https://poortrader.com/terms) and
[privacy policy](https://poortrader.com/privacy).

## License

kiwiboard is source-available under the
[PolyForm Noncommercial License 1.0.0](LICENSE). You may use, copy, modify and
share it for noncommercial purposes such as personal use, study, research and
hobby projects. Commercial use is not permitted; contact the author for a
commercial license.

Versions published earlier as Poor Trader Dashboard were released under
GPL-3.0 and remain available under those terms; a copy is kept in
[poor-trader-dashboard-backup](https://github.com/WENHA0ZHANG/poor-trader-dashboard-backup).
