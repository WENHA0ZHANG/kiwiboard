"""A price to buy at when a stock has no setup and no base (plan document, 3.6).

Trades the days walk_plan.cjs marks "g", with a stop order above the day's high
or the high of the last 10, 20 or 50 sessions, and at the close of any day to
compare. One trade at a time per stock and rule, liquid stocks only, sold in the
two ways of bt_common.simulate. Reads work/bt/plan_*.json."""
import glob, json, os
from multiprocessing import Pool
import numpy as np, pandas as pd
from bt_common import SP, load_bars, features, simulate

RULES = {   # sessions, stop
    'at the close':          (0, 'atr'),
    "day's high, its low":   (1, 'low'),
    "day's high":            (1, 'atr'),
    '10-day high':           (10, 'atr'),
    '20-day high':           (20, 'atr'),
    '50-day high':           (50, 'atr'),
}
KINDS = {}
for name in glob.glob(os.path.join(SP, 'bt', 'plan_*.json')):
    KINDS.update(json.load(open(name)))

def trades(sym):
    b = load_bars(sym); f = features(b); o, h, l, c = b['o'], b['h'], b['l'], b['c']; n = len(c)
    start, kinds = KINDS[sym]['from'], KINDS[sym]['kinds']
    none = np.zeros(n, bool); none[start:start + len(kinds)] = [k == 'g' for k in kinds]
    days = np.flatnonzero(none & (f['dv20'] >= 2e7) & (c >= 10)); days = days[days < n - 1]
    up = (c > f['e21']) & (f['e21'] > f['e50']); down = (c < f['e21']) & (f['e21'] < f['e50'])
    out, atr = [], f['atr']
    for rule, (back, kind) in RULES.items():
        high = pd.Series(h).rolling(back).max().values if back else c
        busy = -1
        for t in days:
            if t <= busy: continue
            if back:
                j = t + 1
                if not h[j] > high[t] or o[j] > high[t] * 1.05: continue   # not reached, or a gap too far over it
                entry, floor = max(high[t], o[j]), high[t] * 0.93
                stop = max(l[t] if kind == 'low' else high[t] - atr[t], floor)
            else:
                j, entry = t, c[t]
                stop = entry * (1 - min(7, f['adr'][t], atr[t] / entry * 100) / 100)
            risk = (entry - stop) / entry
            if not 0.01 <= risk <= 0.12: continue
            plan, x1 = simulate(b, f, j, entry, stop, 'A', enter_at_close=not back)
            trend, x2 = simulate(b, f, j, entry, stop, 'B', enter_at_close=not back)
            busy = max(x1, x2)
            out.append((rule, plan, trend, risk * 100, int(b['d'][j][:4]), 'up' if up[t] else 'down' if down[t] else 'mixed', f['adr'][t]))
    # How far off the 20-day high is, and how soon it is reached.
    high = pd.Series(h).rolling(20).max().values
    ahead = lambda t, k: h[t + 1:t + 1 + k].max() > high[t]
    far = [((high[t] / c[t] - 1) * 100, ahead(t, 5), ahead(t, 20)) for t in np.flatnonzero(none)[::5] if t < n - 20]
    return out, far, len(days)

def row(name, d):
    print(f"{name:<26}{len(d):>8,}{(d.plan >= 2.99).mean() * 100:>8.1f}%{d.plan.mean():>+9.3f}{d.trend.mean():>+9.3f}{d.risk.mean():>7.1f}%")

if __name__ == '__main__':
    with Pool(min(6, os.cpu_count() or 1)) as pool:
        got = pool.map(trades, sorted(KINDS), chunksize=8)
    D = pd.DataFrame([x for g in got for x in g[0]], columns=['rule', 'plan', 'trend', 'risk', 'year', 'state', 'adr'])
    print(f"{len(KINDS)} stocks, {sum(g[2] for g in got):,} liquid days without a setup or base\n")
    print(f"{'buy':<26}{'trades':>8}{'+3R':>9}{'plan R':>9}{'trend R':>9}{'risk':>8}")
    for rule in RULES: row(rule, D[D.rule == rule])
    d = D[D.rule == '20-day high']; print('\n20-day high')
    for state in ('up', 'mixed', 'down'): row('  trend ' + state, d[d.state == state])
    row('  2018-2022', d[d.year <= 2022]); row('  2023-2026', d[d.year > 2022]); row('  ADR 4% and more', d[d.adr >= 4])
    far = pd.DataFrame([x for g in got for x in g[1]], columns=['far', 'in5', 'in20'])
    print('\nfrom the close to the 20-day high: ' + ', '.join(f"{int(q * 100)}% {far.far.quantile(q):.1f}%" for q in (.1, .25, .5, .75, .9)))
    print(f"reached within 5 sessions {far.in5.mean() * 100:.0f}%, within 20 {far.in20.mean() * 100:.0f}%")
