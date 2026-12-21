"""IPO base variants on stocks that listed inside the data (first bar after 2016-02-01).

A young stock pauses just under a high and breaks out: which high, how young, how close?
Each variant buys a stop at the high within 5 sessions of the signal day (stop: the
5-day low, at most 8% under the high; risk 1-10%), one trade at a time, both exits of
bt_common.simulate (plan: +3R / -1R / 30 sessions; trend: breakeven after +2R, close
under EMA21, 60 sessions). Variant F is the production rule (lib/setups.ts ipoBase):
the high of the first five sessions, not closed above since, in the first 250 sessions.
Needs work/screens.pkl (screens.py) for the momentum-screen variants.

  python3 research/backtest/bt_ipo.py
"""
import os, json, warnings; warnings.filterwarnings('ignore')
import numpy as np, pandas as pd
from bt_common import load_bars, features, simulate, SP
pd.set_option('display.width', 250)
syms = [f[:-5] for f in sorted(os.listdir(os.path.join(SP, 'data', 'stocks'))) if f.endswith('.json')]
young = []
for s in syms:
    r = json.load(open(os.path.join(SP, 'data', 'stocks', s + '.json')))
    if r and r[0][0] >= '2016-02-01': young.append(s)
S = pd.read_pickle(os.path.join(SP, 'screens.pkl')).set_index(['s', 'd'])[['mom', 'lead']]
def ema(x, n):
    out = np.empty_like(x); k = 2 / (n + 1); out[0] = x[0]
    for i in range(1, len(x)): out[i] = x[i] * k + out[i - 1] * (1 - k)
    return out
def run(max_age=480, min_age=12, first_k=None, near=0.90, pause=3, depth=0.65, quiet=True, ema_ok=True, min_px=10, need_mom=False, window=5):
    out = []
    for s in young:
        b = load_bars(s); f = features(b); c, h, l, v, o = b['c'], b['h'], b['l'], b['v'], b['o']; n = len(c)
        e21 = ema(c, 21); busy = -1
        for t in range(min_age, min(n - 2, max_age)):
            if t <= busy: continue
            if first_k:   # pivot = high of the first k sessions; must not have closed above it since
                top = h[:first_k].max(); a = int(np.argmax(h[:first_k]))
                if c[first_k:t].max(initial=0) > top: continue
            else:
                a = int(np.flatnonzero(h[:t + 1] == h[:t + 1].max())[-1]); top = h[a]
            if t - a < pause or not (c[t] < top) or c[t] < top * near: continue
            if ema_ok and c[t] < e21[t]: continue
            if l[a + 1:t + 1].min() < top * depth: continue
            if quiet and not (v[t - 4:t + 1].mean() < v[2:t + 1].mean()): continue
            dv = (v[max(0, t - 19):t + 1] * c[max(0, t - 19):t + 1]).mean()
            if dv < 20e6 or c[t] < min_px: continue
            if need_mom:
                k = (s, b['d'][t])
                if k not in S.index or not (S.loc[k, 'mom'] or S.loc[k, 'lead']): continue
            stop0 = max(l[t - 4:t + 1].min(), top * 0.92)
            j = None
            for k in range(t + 1, min(n, t + 1 + window)):
                if h[k] >= top: j = k; entry = max(top, o[k]); break
            if j is None: continue
            stop = stop0
            if not (stop < entry) or (entry - stop) / entry > 0.10 or (entry - stop) / entry < 0.01: continue
            ra, ja = simulate(b, f, j, entry, stop, 'A'); rb, jb = simulate(b, f, j, entry, stop, 'B')
            if ra is None: continue
            busy = max(ja, jb)
            out.append(dict(s=s, d=b['d'][t], yr=int(b['d'][t][:4]), age=t, Ra=ra, Rb=rb, win=ra >= 2.99))
    T = pd.DataFrame(out)
    if not len(T): return pd.Series(dict(n=0))
    h1 = T[T.yr <= 2022]; h2 = T[T.yr > 2022]
    return pd.Series(dict(n=len(T), stocks=T.s.nunique(), win3R=round(T.win.mean() * 100, 1), planR=round(T.Ra.mean(), 3), trendR=round(T.Rb.mean(), 3),
                          capped=round(T.Rb.clip(upper=5).mean(), 3), plan_18_22=round(h1.Ra.mean(), 3), plan_23_26=round(h2.Ra.mean(), 3),
                          trend_18_22=round(h1.Rb.mean(), 3), trend_23_26=round(h2.Rb.mean(), 3), yrs_pos=int((T.groupby('yr').Ra.mean() > 0).sum()), yrs=T.yr.nunique()))
V = {
 'A current (ATH, <=480, 10%)': dict(),
 'B ATH, age<=60': dict(max_age=60),
 'C ATH, age<=120': dict(max_age=120),
 'D IPO-range high (first 5), age<=120': dict(first_k=5, max_age=120),
 'E IPO-range high (first 3), age<=120': dict(first_k=3, max_age=120),
 'F IPO-range high (first 5), age<=250': dict(first_k=5, max_age=250),
 'G ATH, within 5%': dict(near=0.95),
 'H ATH, within 15%': dict(near=0.85),
 'I ATH, pause>=8': dict(pause=8),
 'J ATH, no quiet rule': dict(quiet=False),
 'K ATH, momentum screen': dict(need_mom=True),
 'L ATH, price>=5': dict(min_px=5),
 'M IPO-range high (first 5), age<=120, mom': dict(first_k=5, max_age=120, need_mom=True),
 'N ATH, age<=250': dict(max_age=250),
}
R = pd.DataFrame({k: run(**v) for k, v in V.items()}).T
print(R.to_string())
