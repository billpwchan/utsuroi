// How heavy a world this visit opens on. On a phone or a slow line the maps come at half size (scripts/slim.mjs cuts
// them during the build) and what only shows further along the walk arrives after the sheet has opened. A computer then
// gets the full maps too (bringFull in assets.js); a quick line has them from the first frame.
const FAST = 60e6 / 8; // bytes a second from which the whole world lands in about 20 s
const KEY = 'ut.line', PROBES = './assets/lm/probes.bin';
const less = new Set(__SLIM__); // empty while developing: the light copies only exist in a build
const kept = () => { try { return localStorage.getItem(KEY); } catch { return null; /* private window */ } };
const keep = (v) => { try { localStorage.setItem(KEY, v); } catch { /* timed again next visit */ } };

const small = matchMedia('(pointer: coarse)').matches || navigator.connection?.saveData;

export let slow = false;
// a computer on a slow line opens on the light copies and gets the full ones while the visitor looks round
export let followUp = false;
// the next visit starts on the full maps if they are still in the browser's cache; the file that times the line then
// comes from there too, at once, so it is timed again rather than trusted
export const wholeWorldIsHere = () => keep('full');
export const slimUrl = (url) => {
  const path = url.slice('./assets/'.length);
  return slow && less.has(path) ? url.replace(/\.(ktx2|glb)$/, '.s.$1') : url;
};

let probes = null;
export const probeData = () => (probes ??= fetch(PROBES).then((r) => r.arrayBuffer()));

// times the first file everybody needs (3 MB) before the maps are asked for; a line seen before is not timed again
export async function timeLine() {
  slow = await isSlow();
  followUp = slow && !small;
}
async function isSlow() {
  const asked = new URLSearchParams(location.search).get('line');
  if (asked) return asked === 'slow';
  if (small) return true;
  if (kept() && kept() !== 'full') return kept() === 'slow';
  let told;
  const verdict = new Promise((r) => { told = r; });
  probes = fetch(PROBES).then(async (res) => {
    const reader = res.body.getReader(), parts = [];
    let got = 0, from = 0, t0 = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      got += value.length;
      // the first part says how fast the connection warms up, not how fast it is
      if (!t0 && got > 6e5) { t0 = performance.now(); from = got; }
      const ms = performance.now() - t0;
      if (t0 && got - from > 1.5e6) told((got - from) / Math.max(1, ms) * 1000 < FAST);
      else if (t0 && ms > 1200) told(true);
    }
    told(false);
    return new Blob(parts).arrayBuffer();
  });
  probes.catch(() => told(false));
  // a line that brings nothing at all for three seconds is slow whatever it does next
  return Promise.race([verdict, new Promise((r) => setTimeout(r, 3000, true))]);
}

// once everything is here: what the line really did, for the next visit. Files from the browser's own cache say nothing
export function rememberLine() {
  const got = performance.getEntriesByType('resource').filter((e) => e.transferSize > 2e5);
  const bytes = got.reduce((n, e) => n + e.transferSize, 0);
  if (bytes < 1e7) { if (!kept()) keep(slow ? 'slow' : 'fast'); return; }
  const ms = Math.max(...got.map((e) => e.responseEnd)) - Math.min(...got.map((e) => e.requestStart));
  keep(bytes / ms * 1000 < FAST ? 'slow' : 'fast');
}
