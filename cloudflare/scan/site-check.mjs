/**
 * Is the site up, and does the Worker run on time? Asked from outside, by the
 * workflow of the market scan: the Worker tells its admin what isn't updated
 * (lib/site-check.ts), but not that it has stopped itself. A problem fails the
 * workflow, and GitHub sends an e-mail about that.
 */
const SITE = process.env.SITE_URL || "https://poortrader.com";
const API = process.env.API_URL || "https://api.poortrader.com";
const HOUR = 3600_000;
const TRIES = 3, PAUSE = 20_000;

/** The answer's text. A short trouble isn't worth an e-mail: asked three times. */
async function ask(url) {
  for (let i = 1; ; i++) {
    try {
      const resp = await fetch(url, { headers: { "User-Agent": "kiwiboard-check" }, signal: AbortSignal.timeout(15_000) });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      return await resp.text();
    } catch (e) {
      if (i === TRIES) throw new Error(`${url} doesn't answer: ${e.message}`);
      await new Promise((r) => setTimeout(r, Number(process.env.PAUSE_MS ?? PAUSE)));
    }
  }
}

const problems = [];
const look = async (what) => { try { await what(); } catch (e) { problems.push(e.message); } };

await look(async () => {
  if (!(await ask(`${SITE}/`)).includes("<title>kiwiboard")) problems.push(`${SITE} shows another page`);
});
await look(async () => {
  const text = await ask(`${API}/api/status`);
  if (!text.startsWith("{")) throw new Error(`${API}/api/status answers something else`);
  const { last_update, check } = JSON.parse(text);
  const older = (at, hours) => !(Date.now() - Date.parse(at) < hours * HOUR);
  if (older(last_update, 3)) problems.push(`The Worker refreshes every 30 minutes, last at ${last_update}`);
  if (older(check?.at, 36)) problems.push(`The Worker checks itself every day, last at ${check?.at}`);
  else if (!check.told) problems.push(`Not updated, and there was nobody to tell: ${check.late.map((x) => x.name).join(", ")}`);
});

for (const p of problems) console.log(`::error::${p}`);
if (!problems.length) console.log("The site is up and the Worker runs on time.");
process.exitCode = problems.length ? 1 : 0;
