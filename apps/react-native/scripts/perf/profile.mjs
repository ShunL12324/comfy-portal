// Hermes CPU profiles (Chrome DevTools format): symbolication through Metro's /symbolicate and the summaries the
// navigation benchmark prints.

const IDLE = /^\((idle|program|root)\)$|^\[root\]$|^\[idle\]$/i;

/** Maps every distinct bundle frame in the profile to its source position, in batches, through Metro. */
export async function symbolicate(profile, metro) {
  const keyOf = (cf) => `${cf.url}|${cf.lineNumber}|${cf.columnNumber}`;
  const frames = new Map();
  for (const n of profile.nodes) {
    const cf = n.callFrame;
    if (!/^https?:/.test(cf.url || '')) continue;
    frames.set(keyOf(cf), cf);
  }
  const mapped = (s) => s && s.file && !/^https?:/.test(s.file) && s.lineNumber != null;
  const out = new Map();
  // Hermes reports some functions at a column just before the first source mapping on their line; those are
  // retried a few columns further on.
  for (const shift of [0, 1, 5, 12]) {
    const list = [...frames.values()].filter((cf) => !mapped(out.get(keyOf(cf))));
    for (let i = 0; i < list.length; i += 400) {
      const batch = list.slice(i, i + 400);
      const stack = batch.map((cf) => ({
        file: cf.url,
        lineNumber: cf.lineNumber + 1,
        column: cf.columnNumber + shift,
        methodName: cf.functionName,
      }));
      try {
        const res = await fetch(`http://${metro}/symbolicate`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ stack }),
          signal: AbortSignal.timeout(120000),
        });
        const json = await res.json();
        json.stack.forEach((s, j) => mapped(s) && out.set(keyOf(batch[j]), s));
      } catch (e) {
        console.warn('symbolicate failed:', e.message);
      }
    }
  }
  // Rewrite the profile's frames in place, so the saved .cpuprofile opens with source names in DevTools.
  for (const n of profile.nodes) {
    const s = out.get(keyOf(n.callFrame));
    if (!mapped(s)) continue;
    n.callFrame = {
      ...n.callFrame,
      functionName: s.methodName && s.methodName !== '<unknown>' ? s.methodName : n.callFrame.functionName,
      url: s.file,
      lineNumber: (s.lineNumber || 1) - 1,
      columnNumber: s.column || 0,
    };
  }
  return profile;
}

const short = (file, root) => {
  if (!file) return '';
  let f = file.startsWith(root) ? file.slice(root.length + 1) : file;
  const nm = f.lastIndexOf('node_modules/');
  if (nm >= 0) f = f.slice(nm + 'node_modules/'.length).replace(/^\.pnpm\/[^/]+\/node_modules\//, '');
  return f;
};

/** Sample timestamps (ms, the app's performance.now clock) and the node each one landed in. */
function samples(profile) {
  const out = [];
  let t = profile.startTime;
  for (let i = 0; i < profile.samples.length; i++) {
    t += profile.timeDeltas[i];
    out.push({ t: t / 1000, id: profile.samples[i] });
  }
  return out;
}

/** Busy JS time inside [from, to): every sample that is not idle, weighted by the interval to the next sample. */
export function busyBetween(profile, from, to) {
  const byId = new Map(profile.nodes.map((n) => [n.id, n]));
  const s = samples(profile);
  let busy = 0;
  for (let i = 0; i < s.length - 1; i++) {
    if (s[i].t < from || s[i].t >= to) continue;
    const name = byId.get(s[i].id).callFrame.functionName;
    if (!IDLE.test(name)) busy += s[i + 1].t - s[i].t;
  }
  return busy;
}

/**
 * Self time per function and inclusive time per app function (files under src/), over the samples inside the
 * given windows. Inclusive time counts a function once per sample even when it recurses.
 */
export function hotspots(profile, windows, root) {
  const byId = new Map(profile.nodes.map((n) => [n.id, n]));
  const parent = new Map();
  for (const n of profile.nodes) for (const c of n.children || []) parent.set(c, n.id);
  const inWindow = (t) => windows.some(([a, b]) => t >= a && t < b);
  const s = samples(profile);
  const self = new Map();
  const app = new Map();
  let busy = 0;
  for (let i = 0; i < s.length - 1; i++) {
    if (!inWindow(s[i].t)) continue;
    const dt = s[i + 1].t - s[i].t;
    const node = byId.get(s[i].id);
    const cf = node.callFrame;
    if (IDLE.test(cf.functionName)) continue;
    busy += dt;
    const k = `${cf.functionName || '(anonymous)'}  ${short(cf.url, root)}:${cf.lineNumber + 1}`;
    self.set(k, (self.get(k) || 0) + dt);
    const seen = new Set();
    for (let id = s[i].id; id !== undefined; id = parent.get(id)) {
      const f = byId.get(id).callFrame;
      const file = short(f.url, root);
      if (!file.startsWith('src/')) continue;
      const key = `${f.functionName || '(anonymous)'}  ${file}`;
      if (seen.has(key)) continue;
      seen.add(key);
      app.set(key, (app.get(key) || 0) + dt);
    }
  }
  const top = (m, n) => [...m].sort((a, b) => b[1] - a[1]).slice(0, n);
  return { busy, self: top(self, 25), app: top(app, 25) };
}
