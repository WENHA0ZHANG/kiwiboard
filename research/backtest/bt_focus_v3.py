"""Special Focus trades split by the scan v3 flags: screens, industry themes and market stage.

Inputs: the walk.cjs output of the production analysis bundle (work/bt/v2/sig_*.jsonl,
see README) and work/screens.pkl (screens.py). Every setup or Special Focus base is
traded with its own entry rule, as in bt_focus_v2.py (plan exit +3R / -1R / 30
sessions; trend exit breakeven after +2R, close under EMA21, 60 sessions), one trade
at a time per stock. Each trade then gets the flags of its signal day:
  mom / lead     the two screens (screens.py)
  hot            its industry has >= HOT_MIN momentum names and >= HOT_SHARE of its
                 liquid names pass
  stage          share of all liquid stocks passing the momentum screen's price part
                 (RSI12 >= 60, close > SMA50 and EMA21), and SPY above a rising SMA50
"""
import os, sys, glob, warnings
import numpy as np, pandas as pd
from bt_common import load_bars, features, simulate, SP
warnings.filterwarnings('ignore')
pd.set_option('display.width', 250); pd.set_option('display.max_rows', 300)
DIR = sys.argv[1] if len(sys.argv) > 1 else os.path.join(SP, 'bt', 'v2')
HOT_MIN, HOT_SHARE = 4, 0.25

sig = pd.concat([pd.read_json(p, lines=True) for p in sorted(glob.glob(os.path.join(DIR, 'sig_*.jsonl')))], ignore_index=True)
sig = sig.sort_values(['s', 'i']).reset_index(drop=True)
PRI = {'EP': 3, 'TIGHT_PB': 2, 'PB21': 1, 'IPO': 2}


def trades(rows):
    out = []
    for sym, g in rows.groupby('s'):
        b = load_bars(sym); f = features(b); n = len(b['c'])
        busy = -1
        for r in g.itertuples(index=False):
            t = r.i
            if t <= busy or t + 2 >= n: continue
            su = [x for x in (r.su if isinstance(r.su, list) else []) if not (x['c'] == 'PB21' and x['w'])]
            su.sort(key=lambda x: -PRI.get(x['c'], 0))
            j = None; at_close = False
            if su:
                x = su[0]
                if x['c'] == 'EP':
                    etype = 'EP'; j = t; at_close = True
                    entry = b['c'][t]; stop = max(b['l'][t], entry * 0.92)
                elif x['c'] == 'IPO':
                    etype = 'IPO'
                    for k in range(t + 1, min(n, t + 6)):
                        if b['h'][k] >= x['tr']:
                            j = k; entry = max(x['tr'], b['o'][k]); stop = x['sl']; break
                else:
                    etype = x['c']
                    if b['h'][t + 1] > x['tr']:
                        j = t + 1; entry = max(x['tr'], b['o'][j]); stop = x['sl']
            elif r.pk == 'breakout' and r.pv == r.pv and r.pv and r.fs >= 4:
                etype = 'BASE'
                P = float(r.pv)
                for k in range(t + 1, min(n, t + 6)):
                    if b['h'][k] >= P:
                        j = k; entry = max(P, b['o'][k]); stop = float(r.pst); break
            else:
                continue
            if j is None or not (stop < entry) or (entry - stop) / entry > 0.10 or (entry - stop) / entry < 0.01:
                continue
            ra, ja = simulate(b, f, j, entry, stop, 'A', enter_at_close=at_close)
            rb, jb = simulate(b, f, j, entry, stop, 'B', enter_at_close=at_close)
            if ra is None: continue
            busy = max(ja, jb)
            out.append(dict(s=sym, d=b['d'][t], yr=int(b['d'][t][:4]), etype=etype, fs=r.fs, Ra=ra, Rb=rb,
                            win=ra >= 2.99, risk_pct=(entry - stop) / entry * 100, adr=r.adr))
    return pd.DataFrame(out)


def summ(x):
    return pd.Series(dict(n=len(x), win3R=round(x.win.mean() * 100, 1), planR=round(x.Ra.mean(), 3),
                          trendR=round(x.Rb.mean(), 3), trend_capped5=round(x.Rb.clip(upper=5).mean(), 3),
                          win_trend=round((x.Rb > 0).mean() * 100, 1)))


if __name__ == '__main__':
    T = trades(sig[(sig.su.apply(lambda v: isinstance(v, list) and len(v) > 0)) | ((sig.pk == 'breakout') & (sig.fs >= 4))])
    S = pd.read_pickle(os.path.join(SP, 'screens.pkl'))
    S['liquid'] = (S.dvol20 >= 20e6) & (S.c >= 5)
    L = S[S.liquid & (S.industry != 'Unknown')]
    cnt = L.groupby(['d', 'industry'], observed=True).agg(n_mom=('mom', 'sum'), n_liq=('mom', 'size')).reset_index()
    cnt['share'] = cnt.n_mom / cnt.n_liq
    stage = S[S.liquid].groupby('d').agg(breadth=('trend', 'mean'))
    spy = load_bars('SPY') if os.path.exists(os.path.join(SP, 'data', 'stocks', 'SPY.json')) else None
    import json
    rows = json.load(open(os.path.join(SP, 'data', 'yahoo', 'SPY.json')))
    sd = pd.Series([r[4] for r in rows], index=[r[0] for r in rows])
    sma50 = sd.rolling(50).mean()
    stage['spy_up'] = ((sd > sma50) & (sma50 > sma50.shift(10))).reindex(stage.index)
    T = T.merge(S[['d', 's', 'mom', 'lead', 'trend', 'industry', 'chg63', 'rsi12', 'dvol20']], on=['d', 's'], how='left')
    T = T.merge(cnt, on=['d', 'industry'], how='left').merge(stage, left_on='d', right_index=True, how='left')
    T['hot'] = (T.n_mom >= HOT_MIN) & (T.share >= HOT_SHARE)
    T['screen'] = np.select([T.lead == True, T.mom == True], ['leader', 'momentum'], 'neither')
    T['fs4'] = T.fs >= 4
    T.to_pickle(os.path.join(DIR, 'trades_v3.pkl'))

    print(f'{len(T)} trades on {T.s.nunique()} stocks, {T.d.min()} .. {T.d.max()}')
    print('\n=== by entry type ===')
    print(T.groupby('etype').apply(summ).to_string())
    print('\n=== Special Focus (score >= 4) vs the rest ===')
    print(T.groupby('fs4').apply(summ).to_string())
    for col in ('screen', 'hot', 'spy_up'):
        print(f'\n=== by {col} (all trades, then Special Focus only) ===')
        print(T.groupby(col).apply(summ).to_string())
        print(T[T.fs4].groupby(col).apply(summ).to_string())
        print(T.groupby(['etype', col]).apply(summ).to_string())
    T['bq'] = pd.qcut(T.breadth, 4, labels=['low', 'mid-low', 'mid-high', 'high'])
    print('\n=== by market breadth (share of liquid stocks in a momentum uptrend), quartiles ===')
    print(T.groupby('bq').breadth.agg(['min', 'max']).round(3).to_string())
    print(T.groupby('bq').apply(summ).to_string())
    print(T.groupby(['etype', 'bq']).apply(summ).to_string())
    T['half'] = np.where(T.yr <= 2022, '2018-2022', '2023-2026')
    print('\n=== screen x half (all trades) ===')
    print(T.groupby(['half', 'screen']).apply(summ).to_string())
    print(T.groupby(['half', 'hot']).apply(summ).to_string())
