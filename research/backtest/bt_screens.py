"""Do the two screens and industry themes pick stocks that do better afterwards?

Reads work/screens.pkl (screens.py). Returns are close-to-close over the next
20 and 60 sessions; "excess" subtracts that day's average for all liquid stocks
(20-day $ volume >= $20M, close >= $5), so market swings cancel out.
Themes: on each day, an industry is hot when at least MIN_NAMES of its stocks
pass the momentum screen and they are at least MIN_SHARE of its liquid stocks.
"""
import os, sys
import numpy as np, pandas as pd
from paths import WORK

pd.set_option('display.width', 250); pd.set_option('display.max_rows', 200)
S = pd.read_pickle(os.path.join(WORK, 'screens.pkl'))
S = S[(S.d >= '2018-01-02')].copy()
S['liquid'] = (S.dvol20 >= 20e6) & (S.c >= 5)
L = S[S.liquid].copy()
day = L.groupby('d')[['r20', 'r60']].transform('mean')
L['x20'] = L.r20 - day.r20; L['x60'] = L.r60 - day.r60
L['yr'] = L.d.str[:4]


def summ(x):
    return pd.Series(dict(n=len(x), per_day=round(len(x) / L.d.nunique(), 1),
                          r20=round(x.r20.mean(), 2), x20=round(x.x20.mean(), 2), x60=round(x.x60.mean(), 2),
                          med_x60=round(x.x60.median(), 2), up60=round((x.r60 > 0).mean() * 100, 1),
                          beat60=round((x.x60 > 0).mean() * 100, 1)))


print('=== Forward returns, liquid stocks 2018-2026 (x = excess over the same day\'s liquid average) ===')
groups = {'all liquid': L, 'trend part only': L[L.trend], 'momentum': L[L.mom], 'leaders': L[L.lead],
          'momentum, not leader': L[L.mom & ~L.lead], 'both': L[L.mom & L.lead]}
print(pd.DataFrame({k: summ(v) for k, v in groups.items()}).T.to_string())
print('\nmomentum excess by year (x60):')
print(L[L.mom].groupby('yr').apply(summ)[['n', 'per_day', 'x20', 'x60', 'beat60']].to_string())
print('\nleaders excess by year (x60):')
print(L[L.lead].groupby('yr').apply(summ)[['n', 'per_day', 'x20', 'x60', 'beat60']].to_string())

# ── Themes ───────────────────────────────────────────────────────────────────
known = L[L.industry != 'Unknown']
cnt = known.groupby(['d', 'industry'], observed=True).agg(n_mom=('mom', 'sum'), n_liq=('mom', 'size')).reset_index()
cnt['share'] = cnt.n_mom / cnt.n_liq
cnt = cnt.sort_values(['industry', 'd'])
cnt['n_mom_10'] = cnt.groupby('industry', observed=True).n_mom.shift(10)
K = known.merge(cnt, on=['d', 'industry'], how='left')
print('\n=== Themes: momentum names, by how many names of their industry pass that day ===')
M = K[K.mom].copy()
M['others'] = M.n_mom - 1
M['bucket'] = pd.cut(M.others, [-1, 0, 1, 2, 4, 9, 1000], labels=['alone', '+1', '+2', '+3-4', '+5-9', '+10+'])
print(M.groupby('bucket', observed=True).apply(summ).to_string())
print('\nby share of the industry passing:')
M['sbucket'] = pd.cut(M.share, [0, .1, .2, .3, .5, 1.01], labels=['<10%', '10-20%', '20-30%', '30-50%', '50%+'])
print(M.groupby('sbucket', observed=True).apply(summ).to_string())
for mn, sh in ((3, .2), (3, .25), (3, .3), (4, .25), (5, .2)):
    hot = (M.n_mom >= mn) & (M.share >= sh)
    rising = hot & (M.n_mom - M.n_mom_10 >= 2)
    print(f'\nhot = >= {mn} names and >= {int(sh * 100)}% of the industry:')
    print(pd.DataFrame({'hot': summ(M[hot]), 'not hot': summ(M[~hot]), 'hot & rising (+2 in 10d)': summ(M[rising]),
                        'hot, not rising': summ(M[hot & ~rising])}).T.to_string())
    print('  hot industries per day: %.1f' % (cnt[(cnt.n_mom >= mn) & (cnt.share >= sh)].groupby('d').size().reindex(L.d.unique(), fill_value=0).mean()))
M[['d', 's', 'industry', 'n_mom', 'n_liq', 'share', 'n_mom_10']].to_pickle(os.path.join(WORK, 'mom_themes.pkl'))
cnt.to_pickle(os.path.join(WORK, 'theme_counts.pkl'))
