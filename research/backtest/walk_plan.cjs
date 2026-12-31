const fs = require('fs'); const path = require('path');
// Which plan the production computeMetrics gives every stock on every day since
// 2018, as one letter: s (a setup), b (a base within 10% of the price) or g
// (neither: the level to plan with). Bundle the production code first (see
// README): work/analysis.cjs. For bt_levels.py.
const { computeMetrics } = require(process.env.KB_ANALYSIS || path.join(__dirname, 'work', 'analysis.cjs'));
const [dir, outFile, shard, nShards] = [process.argv[2], process.argv[3], +process.argv[4], +process.argv[5]];
const LETTER = { setup: 's', breakout: 'b' };
const files = fs.readdirSync(dir).filter(f => f.endsWith('.json')).sort().filter((_, k) => k % nShards === shard);
const out = {};
for (const f of files) {
  const rows = JSON.parse(fs.readFileSync(path.join(dir, f)));
  const bars = rows.map(r => ({ date: r[0], open: r[1], high: r[2], low: r[3], close: r[4], volume: r[5] }));
  const from = Math.max(259, bars.findIndex(b => b.date >= '2018-01-02'));
  if (from >= bars.length || bars[bars.length - 1].date < '2018-01-02') continue;
  let kinds = '';
  for (let t = from; t < bars.length; t++) {
    const m = computeMetrics('X', bars.slice(Math.max(0, t - 503), t + 1), { lastBarComplete: true, stress: null });
    kinds += LETTER[m.plan_kind] || 'g';
  }
  out[f.replace('.json', '')] = { from, kinds };
}
fs.writeFileSync(outFile, JSON.stringify(out));
console.log('shard', shard, 'files', files.length);
