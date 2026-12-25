// Metro and the simulator's dev client for the e2e runner: start Metro for this checkout (or reuse one), load its
// bundle in the simulator, and hand the simulator back to another Metro afterwards.
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import { App, sleep } from '../screen-audit/cdp.mjs';

const exec = promisify(execFile);
export const BUNDLE_ID = 'com.sillyl12324.comfy-portal';

export async function metroRunning(port) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/status`, { signal: AbortSignal.timeout(1500) });
    return (await res.text()).includes('running');
  } catch {
    return false;
  }
}

/** Starts Metro for `root` on `port`, or reuses one already there. Returns a handle whose stop() undoes only a start. */
export async function startMetro({ port, root, logFile, log }) {
  if (await metroRunning(port)) {
    log(`Metro already on :${port}; reusing it (it has to serve this checkout)`);
    return { port, started: false, stop: async () => {} };
  }
  const fd = fs.openSync(logFile, 'a');
  // CI=1: no watcher and no interactive prompts; each run bundles the checkout as it is.
  const child = spawn('npx', ['expo', 'start', '--dev-client', '--port', String(port)], {
    cwd: root,
    env: { ...process.env, CI: '1' },
    detached: true,
    stdio: ['ignore', fd, fd],
  });
  log(`started Metro :${port} for ${root}, log ${logFile}`);
  const deadline = Date.now() + 90000;
  while (!(await metroRunning(port))) {
    if (Date.now() > deadline) throw new Error(`Metro on :${port} did not start; see ${logFile}`);
    await sleep(1000);
  }
  return {
    port,
    started: true,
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
export async function approveSchemes(sim) {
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
      BUNDLE_ID,
    ]);
}

/** Quits the app and opens it in the dev client on `metro` (host:port). The dev client keeps it for later launches. */
export async function loadBundle(sim, metro) {
  const url = `exp+comfy-portal://expo-development-client/?url=${encodeURIComponent(`http://${metro}`)}`;
  // A client switched from one Metro to another can crash in Fabric; one started afresh doesn't.
  await exec('xcrun', ['simctl', 'terminate', sim.udid, BUNDLE_ID]).catch(() => {});
  await exec('xcrun', ['simctl', 'openurl', sim.udid, url]);
}

/** Loads `metro`'s bundle and attaches to it over CDP (simulator only: see App.assertSimulator). */
export async function attach(sim, { device, metro, log, waitMs = 300000 }) {
  await loadBundle(sim, metro);
  await sleep(4000);
  const app = new App({ device, metro, log });
  await app.connect({ waitMs });
  await app.waitFor(`typeof __r === 'function' && typeof requestAnimationFrame === 'function'`, waitMs, 1000);
  // Let the first screen settle and the dev menu (shown after a bundle switch) come up, then close it.
  await sleep(5000);
  await app.call('quiet').catch(() => {});
  return app;
}

/**
 * The dev menu's own preferences: by default it opens with its onboarding on every launch and floats a Tools button
 * over the top-right of the app. Each flow relaunches the app, so both are turned off for the run. Returns a
 * function that puts back what was there.
 */
export async function quietDevMenu(sim) {
  const keys = {
    EXDevMenuIsOnboardingFinished: 'YES',
    EXDevMenuShowsAtLaunch: 'NO',
    EXDevMenuShowFloatingActionButton: 'NO',
  };
  const run = (args) => exec('xcrun', ['simctl', 'spawn', sim.udid, 'defaults', ...args]);
  const before = {};
  for (const [key, value] of Object.entries(keys)) {
    before[key] = await run(['read', BUNDLE_ID, key]).then(
      ({ stdout }) => stdout.trim(),
      () => null,
    );
    await run(['write', BUNDLE_ID, key, '-bool', value]);
  }
  return async () => {
    for (const [key, value] of Object.entries(before))
      if (value === null) await run(['delete', BUNDLE_ID, key]).catch(() => {});
      else await run(['write', BUNDLE_ID, key, '-bool', value === '1' ? 'YES' : 'NO']).catch(() => {});
  };
}
