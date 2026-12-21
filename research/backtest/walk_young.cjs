const fs = require('fs'); const path = require('path');
// Walk forward over stocks that listed inside the data (first bar after
// 2016-02-01): run the production computeMetrics on every window from the
// listing day, as the Worker sees a young stock (its 2-year fetch starts at
// the listing), and record the days with any setup. Used for the IPO base
// study; walk.cjs skips windows under 260 bars.
const { computeMetrics } = require(process.env.KB_ANALYSIS || path.join(__dirname, 'work', 'analysis.cjs'));
const [dir, outFile] = [process.argv[2], process.argv[3]];
const out = fs.createWriteStream(outFile);
let young = 0;
for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.json')).sort()) {
  const sym = f.replace('.json', '');
  const rows = JSON.parse(fs.readFileSync(path.join(dir, f)));
  if (!rows.length || rows[0][0] < '2016-02-01') continue;
  young++;
  const bars = rows.map(r => ({ date: r[0], open: r[1], high: r[2], low: r[3], close: r[4], volume: r[5] }));
  for (let t = 12; t < Math.min(bars.length, 480); t++) {
    const w = bars.slice(0, t + 1);
    const m = computeMetrics(sym, w, { lastBarComplete: true });
    const setups = m.setups || [];
    if (!setups.length) continue;
    out.write(JSON.stringify({
      s: sym, i: t, d: bars[t].date, fs: m.focus_score, rs: m.focus_reasons.join(' '), adr: m.adr_pct, px: m.price,
      pk: m.plan_kind, pv: m.pivot, pe: m.entry, pst: m.stop, st: null,
      su: setups.map(x => ({ c: x.code, k: x.kind, tr: x.trigger, sl: x.stop, w: x.stress_warning })),
    }) + '\n');
  }
}
out.end(() => console.log('young stocks', young));
