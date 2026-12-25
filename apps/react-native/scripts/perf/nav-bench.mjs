#!/usr/bin/env node
// Navigation benchmark: deep-links the iOS Simulator from Studio through the main routes (or, with --scenario run, opens a large
// workflow's Run page from Studio and goes back; with --scenario nodes, opens that Run page's
// Nodes list and returns to Create) and reports, per switch, the JS thread's busy time
// (Hermes CPU profile), the worst frame (requestAnimationFrame intervals) and, in development, which components
// rendered and why, and what stays mounted. Simulator only: see scripts/screen-audit/cdp.mjs.
//
//   node scripts/perf/nav-bench.mjs [--scenario nav|run|nodes] [--mode dev|prod|both] [--rounds 3] [--gap 1200]
//                                   [--dev-port 8091] [--prod-port 8092] [--home 127.0.0.1:8081|none]
//                                   [--device "iPhone 17 Pro"] [--no-seed] [--keep-data] [--keep-metro] [--no-renders]
//                                   [--renders-only] [--root <checkout>] [--out <dir>]
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { App, sleep, findSimulator } from '../screen-audit/cdp.mjs';
import { LocalSession } from '../screen-audit/session.mjs';
import { checkPorts } from '../screen-audit/seed.mjs';
import { startStub } from '../screen-audit/stub-server.mjs';
import { perfHelpers } from './in-app.mjs';
import { symbolicate, busyBetween, hotspots } from './profile.mjs';

const exec = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const PAGES = ['servers', 'explore', 'gallery', 'agent', 'settings', ''];
/** Components the run scenario counts while the Run page is open, and after going back. */
const CENSUS = [
  'RunCreate',
  'NodeRow',
  'RunToolbar',
  'BaseNode',
  'BottomSheetModal',
  'ThemedBottomSheetModal',
  'SearchableBottomSheet',
  'Sheet',
  'BottomSheetTextInput',
  'NativeMenu',
  'CardSystemMenu',
];
/** Mounted in Create, in the Nodes panel and after Back. */
const NODES_CENSUS = [
  'RunCreate',
  'RunPanel',
  'RunNodeList',
  'SearchField',
  'GroupRow',
  'NodeRow',
  'CardPressLayer',
  'CardSystemMenu',
  'NativeMenu',
];
/** Both workflow scenarios count once during the transition and once it has settled. */
const EARLY_CENSUS_MS = 350;

export function parseArgs(argv) {
  const o = {
    scenario: 'nav',
    mode: 'both',
    rounds: 3,
    gap: undefined,
    devPort: 8091,
    prodPort: 8092,
    home: '127.0.0.1:8081',
    device: 'iPhone 17 Pro',
    seed: true,
    keepData: false,
    keepMetro: false,
    renders: true,
    stubPorts: [8188, 8190],
    out: path.join(os.tmpdir(), 'comfy-portal-perf', new Date().toISOString().replace(/[:.]/g, '-')),
    root: ROOT,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => argv[++i];
    if (a === '--scenario') o.scenario = next();
    else if (a === '--mode') o.mode = next();
    else if (a === '--rounds') o.rounds = Number(next());
    else if (a === '--gap') o.gap = Number(next());
    else if (a === '--dev-port') o.devPort = Number(next());
    else if (a === '--prod-port') o.prodPort = Number(next());
    else if (a === '--home') o.home = next();
    else if (a === '--device') o.device = next();
    else if (a === '--no-seed') o.seed = false;
    else if (a === '--keep-data') o.keepData = true;
    else if (a === '--keep-metro') o.keepMetro = true;
    else if (a === '--no-renders') o.renders = false;
    else if (a === '--renders-only') o.rendersOnly = true;
    else if (a === '--out') o.out = path.resolve(next());
    else if (a === '--root') o.root = path.resolve(next());
    else if (a === '--stub-ports') o.stubPorts = next().split(',').map(Number);
    else if (a === '-h' || a === '--help') {
      console.log(
        fs
          .readFileSync(fileURLToPath(import.meta.url), 'utf8')
          .split('\n')
          .slice(1, 10)
          .join('\n'),
      );
      process.exit(0);
    } else throw new Error('unknown argument ' + a);
  }
  if (!['dev', 'prod', 'both'].includes(o.mode)) throw new Error('--mode must be dev, prod or both');
  if (!['nav', 'run', 'nodes'].includes(o.scenario)) throw new Error('--scenario must be nav, run or nodes');
  // Opening the Run page of a large workflow takes seconds in development; give each step room to settle.
  o.gap ??= o.scenario === 'run' ? 3500 : o.scenario === 'nodes' ? 2500 : 1200;
  checkPorts(o.stubPorts);
  checkPorts([o.devPort, o.prodPort]);
  if (o.stubPorts.includes(o.devPort) || o.stubPorts.includes(o.prodPort))
    throw new Error('Metro and stub ports overlap');
  if (o.home !== 'none' && !/^(127\.0\.0\.1|localhost):\d{1,5}$/.test(o.home))
    throw new Error('expected a local --home Metro or none');
  if (!Number.isInteger(o.rounds) || o.rounds < 1) throw new Error('--rounds must be at least 1');
  return o;
}

const log = (...a) => console.log(`[${new Date().toISOString().slice(11, 19)}]`, ...a);

// Metro ------------------------------------------------------------------------------------------------------------------

async function metroRunning(port) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/status`, { signal: AbortSignal.timeout(1500) });
    return (await res.text()).includes('running');
  } catch {
    return false;
  }
}

/** Starts Metro for this checkout on `port` (or reuses one already there) and returns a handle to stop it. */
async function startMetro(port, prod, outDir, root) {
  if (await metroRunning(port)) {
    log(
      `Metro already on :${port}; reusing it (make sure it serves this checkout${prod ? ' with --no-dev --minify' : ''})`,
    );
    return { port, stop: async () => {} };
  }
  const logFile = path.join(outDir, `metro-${port}.log`);
  const fd = fs.openSync(logFile, 'a');
  const args = ['expo', 'start', '--dev-client', '--port', String(port), ...(prod ? ['--no-dev', '--minify'] : [])];
  const child = spawn('npx', args, {
    cwd: root,
    env: { ...process.env, CI: '1' },
    detached: true,
    stdio: ['ignore', fd, fd],
  });
  log(`started Metro :${port}${prod ? ' (production bundle)' : ''} for ${root}, log ${logFile}`);
  const deadline = Date.now() + 90000;
  while (!(await metroRunning(port))) {
    if (Date.now() > deadline) throw new Error(`Metro on :${port} did not start; see ${logFile}`);
    await sleep(1000);
  }
  return {
    port,
    stop: async () => {
      try {
        process.kill(-child.pid, 'SIGTERM');
      } catch {}
      for (let i = 0; i < 20 && (await metroRunning(port)); i++) await sleep(500);
      log(`stopped Metro :${port}`);
    },
  };
}

/**
 * iOS asks "Open in Comfy Portal?" for every URL simctl opens unless the scheme is approved, and an unanswered prompt
 * stays on screen. Approving both schemes for the simulator bridge (as Detox and Maestro do) skips it.
 */
async function approveSchemes(sim) {
  for (const scheme of ['comfyportal', 'exp+comfy-portal'])
    await exec('xcrun', [
      'simctl',
      'spawn',
      sim.udid,
      'defaults',
      'write',
      'com.apple.launchservices.schemeapproval',
      `com.apple.CoreSimulator.CoreSimulatorBridge-->${scheme}`,
      '-string',
      'com.sillyl12324.comfy-portal',
    ]);
}

/** Loads the bundle from `metro` in the simulator's dev client, then attaches to it. */
async function pointSimulator(sim, metro, device, { waitMs = 300000 } = {}) {
  const url = `exp+comfy-portal://expo-development-client/?url=${encodeURIComponent(`http://${metro}`)}`;
  // A client switched from one Metro to another can crash in Fabric; one started afresh doesn't.
  await exec('xcrun', ['simctl', 'terminate', sim.udid, 'com.sillyl12324.comfy-portal']).catch(() => {});
  await exec('xcrun', ['simctl', 'openurl', sim.udid, url]);
  await sleep(4000);
  const app = new App({ device, metro, log });
  await app.connect({ waitMs });
  if (app.sim.udid !== sim.udid) throw new Error('refusing to use a different simulator');
  // The inspector target exists before the bundle has run (a production bundle can still be building): wait for
  // the runtime's globals, then let the first screen settle and the dev menu (shown after a bundle switch) close.
  await app.waitFor(
    `typeof __r === 'function' && typeof performance === 'object' && typeof requestAnimationFrame === 'function'`,
    waitMs,
    1000,
  );
  await sleep(6000);
  await app.call('quiet').catch(() => {});
  return app;
}

// One measured run ------------------------------------------------------------------------------------------------------

async function deepLink(sim, page) {
  await exec('xcrun', ['simctl', 'openurl', sim.udid, `comfyportal:///${page}`]);
}

async function installPerf(app) {
  return app.eval(`(${perfHelpers.toString()})()`);
}

async function runStep(app, sim, step) {
  if (step.act) await app.eval(step.act);
  else await deepLink(sim, step.link);
}

/** Goes to the pass's first page (through `before`, when the page has to mount afresh) and lets it settle. */
async function startPlan(app, sim, plan, gap) {
  if (plan.before !== undefined) {
    await deepLink(sim, plan.before);
    await sleep(gap);
    await deepLink(sim, plan.start);
    // A large Run page takes seconds to open in development.
    await sleep(Math.max(gap, 4000));
    await app.waitFor(
      "['open', 'close'].every(key => typeof globalThis.__perfHooks?.runNodes?.[key] === 'function')",
      10000,
    );
    return;
  }
  await deepLink(sim, plan.start);
  await sleep(gap);
}

/**
 * The steps one pass follows: a deep link (`link`) or an act inside the app (`act`, evaluated). `nav`: `rounds` passes
 * from Studio through the main routes. `run`: from Studio, open the large workflow's Run page and go back,
 * `rounds` times; round 1 is the first visit. `nodes`: on that Run page, open Nodes and go back, through
 * the actions Run hands `globalThis.__perfHooks` (src/utils/perf-hooks.ts); round 1 is the first opening.
 */
export function scenario(o, ids) {
  const steps = [];
  if (o.scenario === 'nodes') {
    const hook = (act) => `(globalThis.__perfHooks.runNodes.${act}(), 1)`;
    for (let r = 0; r < o.rounds; r++) {
      steps.push({ name: `r${r + 1} open`, round: r + 1, page: 'open', act: hook('open') });
      steps.push({ name: `r${r + 1} close`, round: r + 1, page: 'close', act: hook('close') });
    }
    // Leave Run first, so the Run screen mounts after the hooks are installed.
    return { start: `workflow/${ids.sid0}/run/${ids.harbour}`, before: '', steps };
  }
  if (o.scenario === 'run') {
    const run = `workflow/${ids.sid0}/run/${ids.harbour}`;
    for (let r = 0; r < o.rounds; r++) {
      steps.push({ name: `r${r + 1} open`, round: r + 1, page: 'open', link: run });
      steps.push({ name: `r${r + 1} back`, round: r + 1, page: 'back', link: '' });
    }
    return { start: '', steps };
  }
  for (let r = 0; r < o.rounds; r++)
    for (const page of PAGES) steps.push({ name: `r${r + 1} /${page}`, round: r + 1, page: '/' + page, link: page });
  // The root is Studio. Conversations live at /agent.
  return { start: '', steps };
}

/** The steps under the CPU profiler and the frame recorder. */
async function measure(app, sim, { gap, metro, label, outDir, root, plan }) {
  await installPerf(app);
  await startPlan(app, sim, plan, gap);
  await app.send('Profiler.enable');
  // Hermes samples about every 10 ms by default; 1 ms resolves a 50 ms switch.
  await app.send('Profiler.setSamplingInterval', { interval: 1000 }).catch(() => {});
  await app.eval('globalThis.__perf.start()');
  await app.send('Profiler.start');
  const switches = [];
  for (const step of plan.steps) {
    const t = await app.eval(`globalThis.__perf.mark(${JSON.stringify(step.name)})`);
    await runStep(app, sim, step);
    switches.push({ name: step.name, round: step.round, page: step.page, t });
    await sleep(gap);
  }
  const end = await app.eval('globalThis.__perf.stop()');
  const stopped = await app.send('Profiler.stop', {}, 60000);
  const profile = stopped.result.profile;
  const { frames } = await app.eval('globalThis.__perf.result()', 30000);
  log(`${label}: symbolicating ${profile.nodes.length} profile nodes`);
  await symbolicate(profile, metro);
  fs.writeFileSync(path.join(outDir, `${label}.cpuprofile`), JSON.stringify(profile));

  const intervals = [];
  for (let i = 1; i < frames.length; i++) intervals.push({ t: frames[i], d: frames[i] - frames[i - 1] });
  switches.forEach((s, i) => {
    s.end = i + 1 < switches.length ? switches[i + 1].t : end;
    const fr = intervals.filter((f) => f.t >= s.t && f.t < s.end);
    s.js = busyBetween(profile, s.t, s.end);
    s.worst = fr.length ? Math.max(...fr.map((f) => f.d)) : 0;
    s.over50 = fr.filter((f) => f.d > 50).length;
  });
  const sorted = intervals.map((f) => f.d).sort((a, b) => a - b);
  const frameStats = {
    frames: sorted.length,
    avg: sorted.reduce((a, b) => a + b, 0) / (sorted.length || 1),
    p95: sorted[Math.floor(sorted.length * 0.95)] || 0,
    max: sorted[sorted.length - 1] || 0,
    over50: sorted.filter((d) => d > 50).length,
    over100: sorted.filter((d) => d > 100).length,
  };
  const warm = switches.filter((s) => s.round > 1);
  const hot = hotspots(
    profile,
    (warm.length ? warm : switches).map((s) => [s.t, s.end]),
    root,
  );
  return { label, switches, frameStats, hot };
}

/**
 * One more pass with React render counting on (development only; the counting itself costs JS time), over one
 * round of steps. After each step settles it also counts what is mounted.
 */
async function countRenders(app, sim, { gap, plan, scenario: name }) {
  await installPerf(app);
  const ok = await app.eval('globalThis.__perf.canCountRenders');
  if (!ok) return null;
  await startPlan(app, sim, plan, gap);
  const names = name === 'nodes' ? NODES_CENSUS : CENSUS;
  const census = {};
  const measure = () => app.eval(`globalThis.__perf.census(${JSON.stringify(names)}, ${name === 'nodes'})`, 30000);
  await app.eval('(globalThis.__perf.countRenders = true, globalThis.__perf.start())');
  const early = name === 'nodes' || name === 'run' ? EARLY_CENSUS_MS : 0;
  for (const step of plan.steps.filter((s) => s.round === 1)) {
    await app.eval(`globalThis.__perf.mark(${JSON.stringify(step.page)})`);
    await runStep(app, sim, step);
    if (early) {
      await sleep(early);
      census[`${step.page}@${early}ms`] = await measure();
    }
    await sleep(gap - early);
    census[step.page] = await measure();
    census[step.page].route = await app.eval('globalThis.__audit && globalThis.__audit.route()').catch(() => null);
  }
  await app.eval('(globalThis.__perf.stop(), globalThis.__perf.countRenders = false)');
  const res = await app.eval('globalThis.__perf.result()', 30000);
  const err = await app.eval('globalThis.__perf.walkError || null');
  if (err) log('render walk error:', err);
  return { renders: res.renders, census };
}

// Report -----------------------------------------------------------------------------------------------------------------

const ms = (v) => `${v.toFixed(0).padStart(5)} ms`;
const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);

function report(r) {
  const lines = [];
  const p = (s = '') => lines.push(s);
  p(`\n=== ${r.label} ===`);
  p('switch              JS busy   worst frame   >50ms');
  for (const s of r.switches) p(`${s.name.padEnd(16)} ${ms(s.js)}   ${ms(s.worst)}     ${s.over50}`);
  const cold = r.switches.filter((s) => s.round === 1);
  const warm = r.switches.filter((s) => s.round > 1);
  p();
  p(
    `first visit (round 1): JS ${avg(cold.map((s) => s.js)).toFixed(0)} ms/switch, worst frame ${Math.max(...cold.map((s) => s.worst)).toFixed(0)} ms`,
  );
  if (warm.length)
    p(
      `warm (rounds 2+):      JS ${avg(warm.map((s) => s.js)).toFixed(0)} ms/switch (max ${Math.max(...warm.map((s) => s.js)).toFixed(0)}), ` +
        `worst frame avg ${avg(warm.map((s) => s.worst)).toFixed(0)} ms, max ${Math.max(...warm.map((s) => s.worst)).toFixed(0)} ms`,
    );
  const f = r.frameStats;
  p(
    `frames: ${f.frames}, avg ${f.avg.toFixed(1)} ms, p95 ${f.p95.toFixed(1)}, max ${f.max.toFixed(0)}, >50ms ${f.over50}, >100ms ${f.over100}`,
  );
  p(`\ntop self time (${warm.length ? 'warm switches' : 'all switches'}, busy ${r.hot.busy.toFixed(0)} ms):`);
  for (const [k, v] of r.hot.self) p(`${ms(v)}  ${k}`);
  p('\ntop app functions (inclusive):');
  for (const [k, v] of r.hot.app) p(`${ms(v)}  ${k}`);
  return lines.join('\n');
}

function reportCensus(census) {
  const lines = ['\n=== mounted after each step (development) ==='];
  for (const [step, c] of Object.entries(census)) {
    const { route, ...counts } = c;
    const parts = Object.entries(counts).map(([k, v]) => `${k} ${v}`);
    lines.push(`${step.padEnd(12)} ${parts.join(', ')}${route ? `   [${route}]` : ''}`);
  }
  return lines.join('\n');
}

function reportRenders(renders) {
  const lines = ['\n=== renders per switch (development, one pass) ==='];
  for (const [bucket, b] of Object.entries(renders)) {
    const total = Object.values(b.components).reduce((a, c) => a + c.n, 0);
    const routes = Object.entries(b.byRoute)
      .sort((x, y) => y[1] - x[1])
      .map(([k, v]) => `${k}:${v}`)
      .join(' ');
    lines.push(`\n${bucket}: ${total} component renders in ${b.commits} commits  [by route: ${routes}]`);
    lines.push('  where re-renders start (component [page] why):');
    for (const [k, n] of Object.entries(b.origins || {})
      .sort((x, y) => y[1] - x[1])
      .slice(0, 20))
      lines.push(`  ${String(n).padStart(4)}  ${k}`);
    lines.push('  most rendered:');
    const top = Object.entries(b.components)
      .sort((x, y) => y[1].n - x[1].n)
      .slice(0, 25);
    for (const [name, c] of top) {
      const why = Object.entries(c.why)
        .sort((x, y) => y[1] - x[1])
        .slice(0, 3)
        .map(([k, v]) => `${k}×${v}`)
        .join(', ');
      const where = Object.entries(c.routes)
        .map(([k, v]) => `${k}:${v}`)
        .join(' ');
      lines.push(`  ${String(c.n).padStart(4)}  ${name.padEnd(34)} ${why}   [${where}]`);
    }
  }
  return lines.join('\n');
}

// Main -------------------------------------------------------------------------------------------------------------------

async function main() {
  const o = parseArgs(process.argv.slice(2));
  fs.mkdirSync(o.out, { recursive: true });
  const sim = await findSimulator(o.device);
  log(`simulator ${sim.name} (${sim.udid}); output ${o.out}`);
  await approveSchemes(sim);
  const metros = [];
  const stubs = [];
  const results = [];
  let renders = null;
  let census = null;
  const session = new LocalSession(sim, o.stubPorts);
  const openDev = () => pointSimulator(sim, `127.0.0.1:${o.devPort}`, o.device);
  let app;
  let needDev = false;
  try {
    for (const port of o.stubPorts) {
      const s = startStub({ port });
      await s.ready;
      stubs.push(s);
    }
    const devMetro = await startMetro(o.devPort, false, o.out, o.root);
    metros.push(devMetro);
    app = await openDev();
    const ids = await session.start(app, o.seed);
    const plan = scenario(o, ids);
    // Let the persisted stores write through before another bundle loads them.
    if (o.seed) await sleep(3000);
    if (o.mode !== 'prod') {
      // Reload, so round 1 measures first visits.
      app.close();
      needDev = true;
      app = await openDev();
      needDev = false;
      await session.verify(app);
      if (!o.rendersOnly)
        results.push(
          await measure(app, sim, { ...o, plan, metro: `127.0.0.1:${o.devPort}`, label: 'dev', outDir: o.out }),
        );
      if (o.renders) ({ renders = null, census = null } = (await countRenders(app, sim, { ...o, plan })) ?? {});
    }
    if (o.mode !== 'dev') {
      const prodMetro = await startMetro(o.prodPort, true, o.out, o.root);
      metros.push(prodMetro);
      await session.verify(app);
      app.close();
      needDev = true;
      app = await pointSimulator(sim, `127.0.0.1:${o.prodPort}`, o.device);
      results.push(
        await measure(app, sim, { ...o, plan, metro: `127.0.0.1:${o.prodPort}`, label: 'prod', outDir: o.out }),
      );
    }
  } finally {
    // Production has no Metro module map. Return to the verified dev bundle for cleanup even on a profile error.
    try {
      if (session.fixture && !o.keepData) {
        if (needDev) {
          app?.close();
          app = await openDev();
        }
        log(await session.finish(app));
      }
    } finally {
      app?.close();
      if (session.ids && o.home !== 'none') {
        try {
          if (await metroRunning(Number(o.home.split(':')[1] || 8081))) {
            await exec('xcrun', [
              'simctl',
              'openurl',
              sim.udid,
              `exp+comfy-portal://expo-development-client/?url=${encodeURIComponent(`http://${o.home}`)}`,
            ]);
            log(`simulator pointed back at ${o.home}`);
          }
        } catch (e) {
          log('could not point the simulator back:', e.message);
        }
      }
      for (const s of stubs) await s.close().catch(() => {});
      if (!o.keepMetro) for (const m of metros) await m.stop();
    }
  }
  let text = results.map(report).join('\n');
  if (census) text += '\n' + reportCensus(census);
  if (renders) text += '\n' + reportRenders(renders);
  console.log(text);
  fs.writeFileSync(path.join(o.out, 'report.txt'), text);
  fs.writeFileSync(path.join(o.out, 'results.json'), JSON.stringify({ results, census, renders }, null, 1));
  log(`saved ${o.out}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  main().then(
    () => process.exit(0),
    (e) => {
      console.error(e.stack || e);
      process.exit(1);
    },
  );
