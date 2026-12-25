#!/usr/bin/env node
// End-to-end flows: starts the stub ComfyUI servers, loads this checkout's bundle in the iOS Simulator, seeds fake
// data through the app's stores, runs the agent-device flows in flows/ (Maestro YAML and .ad scripts), then resets
// the data, stops the stubs and hands the simulator back. Exits non-zero when a flow fails. Simulator only.
//
//   pnpm e2e [--flow servers,run] [--metro-port 8096] [--home 127.0.0.1:8081|none] [--device "iPhone 17 Pro"]
//            [--retries 1] [--video failed|all|off] [--out output/e2e/<run>] [--stub-ports 8288,8290]
//            [--keep-data] [--no-seed] [--list]
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { App, findSimulator } from '../screen-audit/cdp.mjs';
import { startStubs, stopStubs } from '../screen-audit/stub-server.mjs';
import { prepareFixture, restoreFixture, seededIds, seedFixture, waitForFixtureStores } from './fixture.mjs';
import { approveSchemes, attach, loadBundle, metroRunning, quietDevMenu, startMetro } from './dev-client.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const FLOWS = path.join(HERE, 'flows');
/** Per attempt: a cold launch of the dev build takes up to a minute on a busy machine. */
const FLOW_TIMEOUT_MS = 180000;

function parseArgs(argv) {
  const o = {
    flows: null,
    metroPort: 8096,
    home: '127.0.0.1:8081',
    device: 'iPhone 17 Pro',
    retries: 1,
    video: 'failed',
    out: path.join(ROOT, 'output', 'e2e', new Date().toISOString().replace(/[:.]/g, '-')),
    stubPorts: [8288, 8290],
    seed: true,
    keepData: false,
    list: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) throw new Error(`${a} needs a value`);
      return argv[++i];
    };
    if (a === '--flow' || a === '--only')
      o.flows = next()
        .split(',')
        .map((s) => s.trim().toLowerCase());
    else if (a === '--metro-port') o.metroPort = Number(next());
    else if (a === '--home') o.home = next();
    else if (a === '--device') o.device = next();
    else if (a === '--retries') o.retries = Number(next());
    else if (a === '--video') o.video = next();
    else if (a === '--out') o.out = path.resolve(next());
    else if (a === '--stub-ports') o.stubPorts = next().split(',').map(Number);
    else if (a === '--keep-data') o.keepData = true;
    else if (a === '--no-seed') o.seed = false;
    else if (a === '--list') o.list = true;
    else if (a === '-h' || a === '--help') {
      console.log(
        fs
          .readFileSync(fileURLToPath(import.meta.url), 'utf8')
          .split('\n')
          .slice(1, 9)
          .join('\n'),
      );
      process.exit(0);
    } else throw new Error('unknown argument ' + a);
  }
  if (!['failed', 'all', 'off'].includes(o.video)) throw new Error('--video must be failed, all or off');
  if (!Number.isInteger(o.metroPort) || o.metroPort <= 0) throw new Error('--metro-port must be a port number');
  if (
    o.stubPorts.length !== 2 ||
    new Set(o.stubPorts).size !== 2 ||
    o.stubPorts.some((p) => !Number.isInteger(p) || p < 1 || p > 65535)
  )
    throw new Error('--stub-ports takes two distinct ports');
  return o;
}

/** The flow files, in order; `--flow` matches a name with or without its number (`servers`, `01`, `01-servers`). */
function selectFlows(only) {
  const all = fs
    .readdirSync(FLOWS)
    .filter((f) => /\.(ad|yaml)$/.test(f))
    .sort();
  if (!only) return all;
  const picked = all.filter((f) => {
    const stem = f.replace(/\.(ad|yaml)$/, '');
    return only.some((q) => stem === q || stem.replace(/^\d+-/, '') === q || stem.startsWith(q));
  });
  if (!picked.length) throw new Error(`no flow matches ${only.join(', ')}; flows: ${all.join(', ')}`);
  return picked;
}

const log = (...a) => console.log(`[e2e ${new Date().toISOString().slice(11, 19)}]`, ...a);

function agentDevice(args, { stdio = 'inherit' } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn('agent-device', args, { cwd: ROOT, stdio });
    p.on('error', (e) =>
      reject(e.code === 'ENOENT' ? new Error('agent-device is not installed (npm i -g agent-device)') : e),
    );
    p.on('exit', (code) => resolve(code ?? 1));
  });
}

/**
 * `agent-device test` runs its own daemon, which can't drive the simulator while another daemon still holds the
 * XCTest runner there (a closed session keeps it warm). Stops an idle daemon; with a live session, says whose it is.
 */
async function freeRunner(sim) {
  let sessions = [];
  try {
    sessions = JSON.parse(execFileSync('agent-device', ['session', 'list', '--json'], { encoding: 'utf8' })).data
      .sessions;
  } catch {}
  if (sessions.length) {
    log(
      `agent-device has open sessions (${sessions.map((s) => s.name ?? s.session ?? '?').join(', ')}); if a flow ` +
        `can't reach ${sim.name}, close the one on it (agent-device close --session <name>) and run again`,
    );
    return;
  }
  await agentDevice(['daemon', 'stop', '--clean'], { stdio: 'ignore' });
  stopOrphanRunners(sim);
  // A suite's own daemon releases the simulator a moment after it exits.
  for (let i = 0; i < 30; i++) {
    let claims = [];
    try {
      const args = ['device', 'status', '--platform', 'ios', '--udid', sim.udid, '--json'];
      const out = execFileSync('agent-device', args, { encoding: 'utf8' });
      claims = JSON.parse(out).data.claims;
    } catch {}
    if (!claims.length) return;
    await new Promise((r) => setTimeout(r, 1000));
  }
  log(`${sim.name} is still claimed by an agent-device session; the next flows may fail to open the app`);
}

/**
 * A suite's daemon can exit without its helpers (agent-device 0.20.10): the XCTest runner's xcodebuild, or now and
 * then a `simctl io recordVideo`, is left behind, owned by launchd. The runner holds the simulator until it idles
 * out, and a recorder makes every later recording fail. Stops those, for this simulator only.
 */
function stopOrphanRunners(sim) {
  const ps = execFileSync('ps', ['-Ao', 'pid=,ppid=,command='], { encoding: 'utf8' });
  for (const line of ps.split('\n')) {
    const m = line.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/);
    if (!m || m[2] !== '1' || !m[3].includes(sim.udid)) continue;
    const command = m[3];
    const runner = command.includes('xcodebuild') && command.includes('AgentDeviceRunner');
    const recorder = command.includes('simctl') && command.includes('recordVideo');
    try {
      // SIGINT lets a recorder finish its file.
      if (runner || recorder) process.kill(Number(m[1]), recorder ? 'SIGINT' : 'SIGTERM');
    } catch {}
  }
}

/** One report for the run: the test cases of every group's JUnit file. */
function mergeJunit(files, out) {
  const suites = files
    .filter((f) => fs.existsSync(f))
    .map((f) => fs.readFileSync(f, 'utf8').match(/<testsuite[\s>][\s\S]*<\/testsuite>/)?.[0])
    .filter(Boolean);
  fs.writeFileSync(
    out,
    `<?xml version="1.0" encoding="UTF-8"?>\n<testsuites>\n  ${suites.join('\n  ')}\n</testsuites>\n`,
  );
}

/** Keeps only failed attempts' videos (agent-device records every attempt). */
function pruneVideos(dir) {
  let kept = 0;
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.mp4')) {
        const result = path.join(d, 'result.txt');
        const passed = fs.existsSync(result) && /^\s*(status:\s*)?pass/im.test(fs.readFileSync(result, 'utf8'));
        if (passed) fs.rmSync(p);
        else kept++;
      }
    }
  };
  if (fs.existsSync(dir)) walk(dir);
  return kept;
}

async function main() {
  const o = parseArgs(process.argv.slice(2));
  const flows = selectFlows(o.flows);
  if (o.list) {
    for (const f of flows) {
      const about = fs
        .readFileSync(path.join(FLOWS, f), 'utf8')
        .split('\n')
        .find((l) => l.startsWith('#'));
      console.log(`${f.padEnd(24)} ${(about || '').replace(/^#\s*/, '')}`);
    }
    return 0;
  }
  const started = Date.now();
  const sim = await findSimulator(o.device);
  try {
    execFileSync('agent-device', ['--version'], { stdio: 'ignore' });
  } catch {
    throw new Error('agent-device is not installed (npm i -g agent-device)');
  }
  fs.mkdirSync(path.join(o.out, 'junit'), { recursive: true });
  // The run's own agent-device daemon: the runner stops its daemon before every flow, and with the shared default
  // state it would also stop anyone else's (a timing driver or a session on another simulator). Device claims and the
  // XCTest runner's build cache stay shared (~/.agent-device), so two runs still can't take the same simulator and
  // nothing is rebuilt. An AGENT_DEVICE_STATE_DIR set by the caller wins.
  process.env.AGENT_DEVICE_STATE_DIR ||= path.join(o.out, 'agent-device');
  log(`agent-device state in ${process.env.AGENT_DEVICE_STATE_DIR}`);
  const metro = `127.0.0.1:${o.metroPort}`;
  let stubs = {};
  let metroHandle = null;
  let app = null;
  let switched = false;
  let fixture;
  let restoreDevMenu = null;
  let code = 1;
  try {
    stubs = await startStubs([
      // Generate on the Run flow finishes by itself, with two images.
      { port: o.stubPorts[0], gpu: 'NVIDIA GeForce RTX 4090', autoRun: 800, emptyDirectoryHost: 'localhost' },
      { port: o.stubPorts[1], gpu: 'NVIDIA GeForce RTX 5090' },
    ]);
    log('stub ComfyUI on', o.stubPorts.join(' and '));
    metroHandle = await startMetro({ port: o.metroPort, root: ROOT, logFile: path.join(o.out, 'metro.log'), log });
    await approveSchemes(sim);
    restoreDevMenu = await quietDevMenu(sim);
    switched = true;
    app = await attach(sim, { device: o.device, metro, log });
    log(`attached to ${app.target.title} on simulator ${sim.udid}`);
    await waitForFixtureStores(app, sim);
    if (o.seed) {
      fixture = await prepareFixture(app, o.stubPorts);
      log('seeded', await seedFixture(app, fixture));
    }
    const vars = await seededIds(app, o.stubPorts, fixture);
    // Every flow relaunches the app; this connection would only go stale.
    app.close();
    app = null;

    // One `agent-device test` per flow and attempt, the simulator freed in between: within one suite, 0.20.10 can
    // start a flow while the previous one's session still holds the device, and retry it at once into the same wall.
    log(`running ${flows.length} flow${flows.length === 1 ? '' : 's'}: ${flows.join(', ')}`);
    const reports = [];
    const failed = [];
    code = 0;
    for (const flow of flows) {
      const stem = flow.replace(/\.(ad|yaml)$/, '');
      const maestro = flow.endsWith('.yaml');
      let exit = 1;
      for (let attempt = 1; attempt <= o.retries + 1 && exit !== 0; attempt++) {
        if (attempt > 1) log(`retrying ${flow} (attempt ${attempt} of ${o.retries + 1})`);
        await freeRunner(sim);
        const junit = path.join(o.out, 'junit', `${stem}-${attempt}.xml`);
        exit = await agentDevice([
          'test',
          path.join(FLOWS, flow),
          ...(maestro ? ['--maestro'] : []),
          '--platform',
          'ios',
          '--udid',
          sim.udid,
          '--timeout',
          String(FLOW_TIMEOUT_MS),
          '--artifacts-dir',
          path.join(o.out, 'artifacts', `${stem}-${attempt}`),
          '--reporter',
          'default',
          '--reporter',
          `junit:${junit}`,
          // agent-device 0.20.10 can't record an .ad script: its recording holds the device the script's `open` needs.
          ...(o.video !== 'off' && maestro ? ['--record-video'] : []),
          ...Object.entries(vars).flatMap(([k, v]) => ['-e', `${k}=${v}`]),
        ]);
        if (exit === 0 || attempt === o.retries + 1) reports.push(junit);
      }
      if (exit !== 0) {
        failed.push(flow);
        code = exit;
      }
    }
    await freeRunner(sim);
    if (failed.length) log(`failed: ${failed.join(', ')}`);
    mergeJunit(reports, path.join(o.out, 'junit.xml'));
    if (o.video === 'failed') pruneVideos(path.join(o.out, 'artifacts'));
  } finally {
    app?.close();
    if (fixture && !o.keepData) {
      try {
        await cleanUp(o, sim, metro, fixture);
      } catch (e) {
        log('fixture cleanup failed:', e.message);
        code = 1;
      }
    }
    await stopStubs(stubs);
    log('stub servers stopped');
    await restoreDevMenu?.();
    await handBack(o, sim, metro, switched, metroHandle).catch((e) => log('hand-back failed:', e.message));
  }
  const secs = ((Date.now() - started) / 1000).toFixed(0);
  log(`${code === 0 ? 'passed' : 'FAILED'} in ${secs} s; report ${path.join(o.out, 'junit.xml')}, artifacts ${o.out}`);
  return code;
}

/** Resets the fake data through a fresh attach: the flows relaunched the app. */
async function cleanUp(o, sim, metro, fixture) {
  const app = new App({ device: o.device, metro, log });
  try {
    await app.connect({ waitMs: 60000 });
    await waitForFixtureStores(app, sim);
    log(await restoreFixture(app, fixture));
  } finally {
    app.close();
  }
}

/** Points the dev client back at the home Metro (if it runs) and stops a Metro this run started. */
async function handBack(o, sim, metro, switched, metroHandle) {
  if (switched && o.home !== 'none' && o.home !== metro) {
    const port = Number(o.home.split(':')[1] || 8081);
    if (await metroRunning(port)) {
      await loadBundle(sim, o.home);
      log(`simulator back on ${o.home}`);
    } else log(`no Metro on ${o.home}; the simulator stays on ${metro}'s last bundle`);
  }
  if (metroHandle?.started) await metroHandle.stop();
}

main().then(
  (code) => process.exit(code),
  (e) => {
    console.error('e2e failed:', e.message);
    process.exit(1);
  },
);
