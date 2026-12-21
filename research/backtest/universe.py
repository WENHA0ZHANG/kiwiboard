"""Stock universe, market caps and industries for the scan v3 study (screens.py).

Writes to work/data/meta/:
  scr_<id>.json   Yahoo's predefined screeners (most_shorted_stocks lists nearly every
                  US equity with market cap, shares and average volumes; most_actives
                  and day_gainers add the day's movers). No cookie needed.
  universe.json   core   S&P 500 + Nasdaq 100, as the production scan (lib/sp500.ts and
                         NDX_MEMBERS in lib/breadth.ts)
                  sp400 / sp600  from Wikipedia (save the two list pages as
                         work/data/wiki/sp400.html and sp600.html first)
                  ext    screener stocks with a $500M market cap, a $2 price and $50M of
                         average daily trading over 3 months
                  all    the union
  shares.json     {SYM: {shares, mcap, px, ftd, qt}} from the screeners
  industry.json   {SYM: [sector, industry, quoteType]} from Yahoo's symbol search
                  (0.25 s apart; only symbols not looked up yet)

Then download the bars for universe["all"] with yahoo_dl.py (2016-01-01 on) and run
screens.py.

  python3 research/backtest/universe.py            # all steps
  python3 research/backtest/universe.py --offline  # rebuild universe.json and shares.json from saved files
"""
import io, json, os, re, sys, threading, time, urllib.parse, urllib.request
import concurrent.futures as cf
import pandas as pd
from paths import WORK

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
META = os.path.join(WORK, 'data', 'meta')
WIKI = os.path.join(WORK, 'data', 'wiki')
UA = {'User-Agent': 'Mozilla/5.0'}
SCREENERS = ['most_shorted_stocks', 'most_actives', 'day_gainers']
EXT = dict(cap=500e6, price=2, dollar_vol=50e6)


def get_json(url, tries=4):
    for attempt in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=30) as r:
                return json.load(r)
        except Exception:
            time.sleep(2 + 3 * attempt)
    return None


def fetch_screener(scr):
    quotes, start, total = [], 0, None
    while True:
        d = get_json(f'https://query1.finance.yahoo.com/v1/finance/screener/predefined/saved?scrIds={scr}&count=250&start={start}')
        if not d:
            print('  screener', scr, 'stopped at', start); break
        res = d['finance']['result'][0]; q = res['quotes']; total = res.get('total')
        quotes += q; start += len(q)
        if not q or start >= (total or 0): break
        time.sleep(0.4)
    keep = ['symbol', 'quoteType', 'exchange', 'marketCap', 'sharesOutstanding', 'averageDailyVolume3Month',
            'averageDailyVolume10Day', 'regularMarketPrice', 'regularMarketVolume', 'firstTradeDateMilliseconds',
            'fiftyDayAverage', 'twoHundredDayAverage', 'longName', 'shortName']
    json.dump([{k: x.get(k) for k in keep} for x in quotes], open(os.path.join(META, f'scr_{scr}.json'), 'w'))
    print('  screener', scr, 'total', total, 'got', len(quotes))


def ts_list(path, name):
    """Tickers from a TypeScript array literal in the Worker (the scan's own lists)."""
    src = open(os.path.join(ROOT, 'cloudflare', 'worker', 'src', 'lib', path), encoding='utf-8').read()
    m = re.search(name + r'[^=]*=\s*\[(.*?)\]', src, re.S)
    return re.findall(r'"([A-Z0-9.\-]+)"', m.group(1)) if m else []


def wiki_symbols(path, min_rows, max_rows):
    if not os.path.exists(path): return []
    for t in pd.read_html(io.StringIO(open(path, encoding='utf-8').read()), flavor='lxml'):
        cols = [str(c) for c in t.columns]
        col = next((c for c in t.columns if str(c) in ('Symbol', 'Ticker', 'Ticker symbol')), None)
        if col is not None and min_rows <= len(t) <= max_rows:
            return [str(s).strip().replace('.', '-') for s in t[col]]
    return []


def build_universe():
    quotes = {}
    for scr in SCREENERS:
        p = os.path.join(META, f'scr_{scr}.json')
        if os.path.exists(p):
            for q in json.load(open(p)):
                quotes.setdefault(q['symbol'], q)
    core = sorted(set(ts_list('sp500.ts', 'SP500_MEMBERS')) | set(ts_list('breadth.ts', 'NDX_MEMBERS')))
    sp400 = wiki_symbols(os.path.join(WIKI, 'sp400.html'), 300, 500)
    sp600 = wiki_symbols(os.path.join(WIKI, 'sp600.html'), 500, 700)

    def liquid(q):
        px = q.get('regularMarketPrice') or 0
        return (q.get('quoteType') == 'EQUITY' and (q.get('marketCap') or 0) >= EXT['cap'] and px >= EXT['price']
                and (q.get('averageDailyVolume3Month') or 0) * px >= EXT['dollar_vol'])
    ext = sorted(s for s, q in quotes.items() if liquid(q))
    allsyms = sorted(set(core) | set(sp400) | set(sp600) | set(ext))
    json.dump(dict(core=core, sp400=sp400, sp600=sp600, ext=ext, all=allsyms), open(os.path.join(META, 'universe.json'), 'w'))
    shares = {s: dict(shares=q.get('sharesOutstanding'), mcap=q.get('marketCap'), px=q.get('regularMarketPrice'),
                      ftd=q.get('firstTradeDateMilliseconds'), qt=q.get('quoteType'))
              for s, q in quotes.items() if s in set(allsyms)}
    json.dump(shares, open(os.path.join(META, 'shares.json'), 'w'))
    print(f'universe: core {len(core)}, sp400 {len(sp400)}, sp600 {len(sp600)}, ext {len(ext)}, all {len(allsyms)}; '
          f'market caps for {len(shares)}')
    return allsyms


def lookup_industries(syms):
    out = os.path.join(META, 'industry.json')
    res = json.load(open(out)) if os.path.exists(out) else {}
    lock = threading.Lock(); nxt = [0.0]

    def get(sym):
        if sym in res: return
        with lock:
            wait = nxt[0] - time.time(); nxt[0] = max(time.time(), nxt[0]) + 0.25
        if wait > 0: time.sleep(wait)
        d = get_json('https://query1.finance.yahoo.com/v1/finance/search?' + urllib.parse.urlencode(
            dict(q=sym, quotesCount=6, newsCount=0, listsCount=0, enableFuzzyQuery='false')), tries=5)
        if d is None: return
        q = next((x for x in d.get('quotes', []) if x.get('symbol') == sym), None)
        with lock:
            res[sym] = [q.get('sectorDisp') or q.get('sector'), q.get('industryDisp') or q.get('industry'), q.get('quoteType')] if q else [None, None, None]

    with cf.ThreadPoolExecutor(max_workers=3) as ex:
        list(ex.map(get, syms))
    json.dump(res, open(out, 'w'))
    miss = [s for s in syms if not (res.get(s) or [None, None])[1]]
    print('industries', len(res), 'without one', len(miss), miss[:40])


if __name__ == '__main__':
    os.makedirs(META, exist_ok=True)
    offline = '--offline' in sys.argv
    if not offline:
        for scr in SCREENERS: fetch_screener(scr)
    syms = build_universe()
    if not offline: lookup_industries(syms)
