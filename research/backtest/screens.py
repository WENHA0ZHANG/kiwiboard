"""Daily trend-and-liquidity screens and industry themes for every stock (Market Scan v3).

Builds work/screens.pkl: one row per stock and session with the two screens the
scan runs (cloudflare/worker/src/lib/screens.ts holds the production rules):

  leaders   market cap >= $10B, 20-day $ volume >= $500M, 20-day volume >= 3M,
            63-session change >= +20%, RSI(12) >= 55, close > EMA21
  momentum  market cap >= $500M, close >= $2, 20-day $ volume >= $50M,
            20-day volume >= 1M, turnover (20-day volume / shares) >= 0.5%,
            RSI(12) >= 60, close > SMA50, close > EMA21

plus forward returns (20 / 60 sessions) and each stock's industry, so the
studies can count how many names of one industry pass at once (themes).

Market cap and shares come from today's Yahoo screener (work/data/meta/shares.json);
past market caps scale today's by the price change. Survivorship bias as in
the other studies: the list is today's stocks.
"""
import os, json, sys
import numpy as np, pandas as pd
from paths import WORK

META = os.path.join(WORK, 'data', 'meta')


def ema(x, n):
    out = np.empty_like(x); k = 2 / (n + 1); out[0] = x[0]
    for i in range(1, len(x)): out[i] = x[i] * k + out[i - 1] * (1 - k)
    return out


def rsi_wilder(c, n):
    d = np.diff(c, prepend=np.nan)
    up = np.where(d > 0, d, 0.0); dn = np.where(d < 0, -d, 0.0)
    out = np.full(len(c), np.nan)
    if len(c) <= n: return out
    ag = up[1:n + 1].mean(); al = dn[1:n + 1].mean()
    out[n] = 100 if al == 0 else 100 - 100 / (1 + ag / al)
    for i in range(n + 1, len(c)):
        ag = (ag * (n - 1) + up[i]) / n; al = (al * (n - 1) + dn[i]) / n
        out[i] = 100 if al == 0 else 100 - 100 / (1 + ag / al)
    return out


def stock_frame(sym, shares, mcap_now):
    rows = json.load(open(os.path.join(WORK, 'data', 'stocks', sym + '.json')))
    if len(rows) < 30: return None
    a = np.array([r[1:] for r in rows], dtype=float)
    d = np.array([r[0] for r in rows])
    o, h, l, c, v = a[:, 0], a[:, 1], a[:, 2], a[:, 3], a[:, 4]
    s = pd.Series(c)
    e21 = ema(c, 21)
    sma50 = s.rolling(50).mean().values
    rsi12 = rsi_wilder(c, 12)
    vol20 = pd.Series(v).rolling(20).mean().values
    dvol20 = pd.Series(v * c).rolling(20).mean().values
    chg63 = (s / s.shift(63) - 1).values * 100
    adr = pd.Series(np.where(l > 0, h / l - 1, np.nan)).rolling(20).mean().values * 100
    mcap = mcap_now * c / c[-1] if mcap_now else np.full(len(c), np.nan)
    turn = vol20 / shares * 100 if shares else np.full(len(c), np.nan)
    lead = (mcap >= 10e9) & (dvol20 >= 500e6) & (vol20 >= 3e6) & (chg63 >= 20) & (rsi12 >= 55) & (c > e21)
    mom = (mcap >= 5e8) & (c >= 2) & (dvol20 >= 50e6) & (vol20 >= 1e6) & (turn >= 0.5) & (rsi12 >= 60) & (c > sma50) & (c > e21)
    trend = (rsi12 >= 60) & (c > sma50) & (c > e21)          # the momentum screen's price part only
    def fwd(k):
        out = np.full(len(c), np.nan)
        if len(c) > k: out[:-k] = (c[k:] / c[:-k] - 1) * 100
        return out
    r20, r60 = fwd(20), fwd(60)
    age = np.arange(len(c))                                    # sessions since the first bar
    return pd.DataFrame(dict(d=d, s=sym, c=c.astype('float32'), lead=lead, mom=mom, trend=trend,
                             rsi12=rsi12.astype('float32'), chg63=chg63.astype('float32'), dvol20=dvol20.astype('float32'),
                             turn=turn.astype('float32'), adr=adr.astype('float32'), sma50ok=c > sma50,
                             r20=r20.astype('float32'), r60=r60.astype('float32'), age=age.astype('int32')))


def build():
    U = json.load(open(os.path.join(META, 'universe.json')))
    sh = json.load(open(os.path.join(META, 'shares.json')))
    ind = json.load(open(os.path.join(META, 'industry.json')))
    frames = []
    for k, sym in enumerate(U['all']):
        m = sh.get(sym) or {}
        mcap = m.get('mcap'); px = m.get('px'); shares = m.get('shares') or (mcap / px if mcap and px else None)
        f = stock_frame(sym, shares, mcap)
        if f is None: continue
        sec, industry = (ind.get(sym) or [None, None])[:2]
        f['sector'] = sec or 'Unknown'; f['industry'] = industry or 'Unknown'
        frames.append(f)
        if k % 200 == 0: print('  built', k, sym, file=sys.stderr)
    S = pd.concat(frames, ignore_index=True)
    for col in ('s', 'sector', 'industry'): S[col] = S[col].astype('category')
    S.to_pickle(os.path.join(WORK, 'screens.pkl'))
    print('rows', len(S), 'stocks', S.s.nunique())
    return S


if __name__ == '__main__':
    build()
