#!/usr/bin/env node
// Screen audit: seeds fake data, starts the stub ComfyUI servers, replays every step in steps.mjs in Dark and
// Light, saves the PNGs and rebuilds the contact sheet. Read only: it never edits app code.
//
//   node scripts/screen-audit/run.mjs [--only <area|id,...>] [--theme dark|light|both] [--out output/screen-audit]
//                                     [--device "iPhone 17 Pro"] [--metro 127.0.0.1:8081] [--keep-data] [--no-seed] [--touch] [--list]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { App, pat, sleep, edgeBrightness } from './cdp.mjs';
import { startStub, startStubs, stopStubs } from './stub-server.mjs';
import { LocalSession } from './session.mjs';
import { steps } from './steps.mjs';
import { buildReport } from './report.mjs';
import { workflow2 } from './fake-data.mjs';
import { analyseTouch, primitiveNames, touchJob, writeTouchReport } from './touch.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const PORTS = { comfy: 8188, cloud: 8190 };

function parseArgs(argv) {
  const o = { theme: 'both', out: 'output/screen-audit', device: 'iPhone 17 Pro', metro: '127.0.0.1:8081', seed: true, keepData: false, list: false, only: null, reloadEvery: 20, touch: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => argv[++i];
    if (a === '--only') o.only = next().split(',').map((s) => s.trim().toLowerCase());
    else if (a === '--theme') o.theme = next();
    else if (a === '--out') o.out = next();
    else if (a === '--device') o.device = next();
    else if (a === '--metro') o.metro = next();
    else if (a === '--keep-data') o.keepData = true;
    else if (a === '--no-seed') o.seed = false;
    else if (a === '--list') o.list = true;
    else if (a === '--touch') o.touch = true;
    else if (a === '--reload-every') o.reloadEvery = Number(next());
    else if (a === '-h' || a === '--help') {
      console.log(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1, 6).join('\n'));
      process.exit(0);
    } else throw new Error('unknown argument ' + a);
  }
  if (!/^(?:127\.0\.0\.1|localhost):\d{1,5}$/.test(o.metro)) throw new Error('expected a local Metro');
  if (!['dark', 'light', 'both'].includes(o.theme)) throw new Error('--theme must be dark, light or both');
  return o;
}

const selected = (opts) =>
  steps.filter((s) => !opts.only || opts.only.some((q) => s.area.toLowerCase() === q || s.area.toLowerCase().startsWith(q) || s.id.toLowerCase().startsWith(q)));

/** The step API (`t` in steps.mjs). Every method is bounded by a timeout. */
export class Ctx {
  constructor(app, runner) {
    this.app = app;
    this.runner = runner;
    this.ids = {};
    this.saved = {};
  }
  get stub() {
    return this.runner.stubs[PORTS.comfy];
  }
  sleep = (ms) => sleep(ms);
  eval = (expr, timeout) => this.app.eval(expr, timeout);
  call = (fn, ...args) => this.app.call(fn, ...args);
  /** Press a control by accessibility label, testID or text (string = exact, RegExp = pattern). opts: long, index, last, contains. */
  press = (m, opts = {}) => this.app.call('press', pat(m), { ...opts, contains: opts.contains ? pat(opts.contains) : undefined });
  tryPress = async (m, opts) => {
    try {
      return await this.press(m, opts);
    } catch {
      return null;
    }
  };
  /** Whether a control `press` would find is mounted. */
  has = async (m, opts = {}) => (await this.app.call('count', pat(m), { ...opts, contains: opts.contains ? pat(opts.contains) : undefined })) > 0;
  /** Chooses a row of an iOS 26 system menu by calling its handler (the menu itself can't be opened or shot). */
  menuItem = (menu, item) => this.app.call('menuItem', pat(menu), pat(item));
  type = (placeholder, text, opts = {}) => this.app.call('typeInto', pat(placeholder), text, opts);
  focus = (placeholder, opts = {}) => this.app.call('focus', pat(placeholder), opts);
  blur = () => this.app.call('blur');
  closeSheets = () => this.app.call('closeSheets');
  setTheme = async (p) => {
    await this.app.call('setTheme', p);
    await sleep(2200);
  };
  waitText = (m, timeout = 8000) => this.app.waitFor(`globalThis.__audit.hasText(${JSON.stringify(pat(m))})`, timeout);
  waitRoute = (re, timeout = 8000) => this.app.waitFor(`new RegExp(${JSON.stringify(re.source)}).test(globalThis.__audit.route() || '')`, timeout);
  /** Polls a Node-side predicate (sync or async) until it returns a truthy value. */
  until = async (fn, timeout = 8000) => {
    const deadline = Date.now() + timeout;
    for (;;) {
      const v = await fn();
      if (v) return v;
      if (Date.now() > deadline) throw new Error('until() timed out');
      await sleep(300);
    }
  };
  restartStub = (port) => this.runner.restartStub(port);
  async ready(m, opts = {}) {
    await this.until(() => this.has(m, opts));
  }
  async tap(m, opts = { last: true }) {
    await this.ready(m, opts);
    return this.press(m, opts);
  }
  async waitInput(m) {
    await this.app.waitFor(`globalThis.__audit.inputs(${JSON.stringify(pat(m))}).some((f) => typeof f.memoizedProps.onChangeText === 'function')`);
  }
  /** Keeps a store field on the Node side (it survives a reload), optionally replacing it with `replacement`. */
  async save(store, field, replacement) {
    const key = store + '.' + field;
    if (!(key in this.saved)) {
      // Wrap the value so CDP preserves the difference between an absent field and null.
      const expr = `globalThis.__audit.S[${JSON.stringify(store)}]().getState()[${JSON.stringify(field)}]`;
      this.saved[key] = (await this.eval(`({ value: ${expr} })`, 15000)).value;
    }
    if (replacement !== undefined) await this.eval(`(globalThis.__audit.S[${JSON.stringify(store)}]().setState({ [${JSON.stringify(field)}]: ${JSON.stringify(replacement)} }), 1)`);
  }
  async restore(store, field) {
    const key = store + '.' + field;
    if (!(key in this.saved)) return;
    const v = JSON.stringify(this.saved[key]);
    await this.eval(`(globalThis.__audit.S[${JSON.stringify(store)}]().setState({ [${JSON.stringify(field)}]: ${v} }), 1)`, 15000);
    delete this.saved[key];
  }
  /** Restores anything a failed step left stashed. */
  async restoreAll() {
    for (const key of Object.keys(this.saved)) {
      const [store, field] = key.split('.');
      await this.restore(store, field);
    }
  }

  /** Return to Studio, then follow the 04A stack. Explicit workflow links keep their connection. */
  async open(p, params) {
    await this.closeSheets();
    await this.blur();
    await this.call('dismissAll');
    await this.call('go', '/');
    await this.waitRoute(/^\/$/);
    const visit = async (control, path) => {
      await this.tap(control);
      await this.app.waitFor(`globalThis.__audit.route() === ${JSON.stringify(path)}`, 10000);
    };
    const settings = {
      '/settings/ai-assistant': 'settings-ai-assistant',
      '/settings/keys': 'settings-keys',
      '/settings/history-workflows': 'settings-history',
      '/settings/guide': 'Connection guide',
      '/settings/about': 'About Comfy Portal',
      '/explore': 'settings-environments',
    };
    if (p === '/gallery') await visit('studio-gallery', p);
    else if (p === '/settings' || p in settings || p.startsWith('/settings/legal/') || (p === '/agent' && !params)) {
      await visit('studio-settings', '/settings');
      if (p === '/agent') {
        await visit('settings-ai-assistant', '/settings/ai-assistant');
        await visit('assistant-open', '/agent');
      } else if (p.startsWith('/settings/legal/')) {
        await visit('About Comfy Portal', '/settings/about');
        await visit(p.endsWith('/privacy') ? 'Privacy policy' : 'Terms of service', p);
      } else if (p !== '/settings') await visit(settings[p], p);
    } else if (p !== '/') {
      if (p.startsWith('/templates/') || p.startsWith('/environments/')) {
        await visit('studio-settings', '/settings');
        await visit('settings-environments', '/explore');
      }
      await this.call('push', params ? { pathname: p, params } : p);
      await this.app.waitFor(`globalThis.__audit.route() === ${JSON.stringify(p)}`, 10000);
    }
    await this.sleep(900);
  }

  async clipboard(value) {
    // Replace both public methods, then verify the installed functions before driving any clipboard action.
    await this.call('mockClipboard', value === 'workflow2' ? JSON.stringify(workflow2) : value);
    this.clipboardPatched = true;
  }

  async cleanup() {
    if (this.clipboardPatched) {
      await this.call('restoreClipboard');
      this.clipboardPatched = false;
    }
    // Leave Run before restoring the original pins and bypasses, even if a step failed.
    try {
      if ('display.displays' in this.saved) await this.open('/');
    } finally {
      await this.restoreAll();
    }
    if (this.environment) {
      // Leave the detail route before removing its backing record.
      await this.open('/');
      await this.app.job(`
        const current = A.S.env().getState();
        const original = A.patches.environment;
        if (!original || original.id !== ${JSON.stringify(this.environment)} || current.getEnvironment(original.id) !== original)
          throw new Error('temporary environment changed, refusing to remove it');
        await current.removeEnvironment(original.id);
        delete A.patches.environment;
      `);
      this.environment = undefined;
    }
  }

  /** Built-in examples are read-only. Never edit or erase a saved record selected by its display name. */
  async openEnvironment(resource, extensions = []) {
    this.environment = await this.app.job(`
      const samples = A.M('src/features/cloud/built-in/index.ts').BUILT_IN_ENVIRONMENTS;
      const sample = samples.find((e) => e.id === 'example-qwen-image-2-1');
      if (!sample || A.patches.environment) throw new Error('cannot create an isolated environment');
      const env = A.S.env();
      const id = await env.getState().addEnvironment({
        ...sample.environment, name: 'Qwen Image 2.1 · Audit', extensions: ${JSON.stringify(extensions)}
      });
      A.patches.environment = env.getState().getEnvironment(id);
      return id;
    `);
    await this.open(resource ? `/environments/${this.environment}/${resource}` : `/templates/${this.environment}`);
  }

}

class Runner {
  constructor(opts) {
    this.opts = opts;
    this.out = path.resolve(ROOT, opts.out);
    this.shots = path.join(this.out, 'shots');
    this.full = path.join(os.tmpdir(), 'comfy-portal-screen-audit-full');
    this.stubs = {};
    this.officePort = PORTS.cloud;
    this.manifest = [];
    this.touch = [];
    this.logFile = path.join(this.out, 'run.log');
  }
  log(...a) {
    const line = `[${new Date().toISOString().slice(11, 19)}] ${a.join(' ')}`;
    console.log(line);
    fs.appendFileSync(this.logFile, line + '\n');
  }
  async startStubs() {
    this.stubs = await startStubs([
      { port: PORTS.comfy, gpu: 'NVIDIA GeForce RTX 4090' },
      { port: PORTS.cloud, gpu: 'NVIDIA GeForce RTX 5090' },
    ]);
    this.log('stub ComfyUI on', Object.keys(this.stubs).join(' and '));
  }
  async restartStub(port) {
    await this.stubs[port]?.close();
    await sleep(1500);
    const s = startStub({ port, gpu: 'NVIDIA GeForce RTX 5090' });
    await s.ready;
    this.stubs[port] = s;
  }
  async stopStubs() {
    await stopStubs(this.stubs);
    this.stubs = {};
  }

  async shoot(step, theme) {
    const name = `${step.id}-${theme}`;
    const full = path.join(this.full, name + '.png');
    const out = path.join(this.shots, name + '.png');
    for (let attempt = 0; attempt < 3; attempt++) {
      await this.app.screenshot(full, out);
      if (step.manualTheme) return { file: path.basename(out) };
      const b = await edgeBrightness(full);
      // Theme changes can take a couple of seconds to reach every view; re-shoot until the edge matches.
      if ((theme === 'light' && b > 120) || (theme === 'dark' && b < 120)) return { file: path.basename(out), brightness: Math.round(b) };
      await sleep(1500);
    }
    return { file: path.basename(out), warning: 'edge brightness does not match the theme (mid-transition or a full-screen image)' };
  }

  /** --touch: the tappables on screen right after the shot, with their hit areas checked (touch.mjs). */
  async measureTouch(step, theme) {
    try {
      this.primitives ??= primitiveNames(ROOT);
      const items = analyseTouch(await this.app.job(touchJob, 20000), this.primitives);
      this.touch.push({ id: step.id, theme, route: step.route, items });
    } catch (e) {
      this.log(`  touch check failed for ${step.id}-${theme}: ${String(e.message || e).slice(0, 200)}`);
    }
  }

  async recover(hard) {
    if (!hard) {
      try {
        await this.app.call('closeSheets');
        await this.app.call('blur');
        await this.app.call('quiet');
        return;
      } catch {}
    }
    this.log('  recovering: reloading the JS bundle');
    await this.app.reload();
    await this.session.verify(this.app);
    this.sinceReload = 0;
  }

  async runStep(step, theme) {
    const t0 = Date.now();
    const entry = { id: step.id, theme, area: step.area, route: step.route, how: step.how, status: 'ok' };
    try {
      if (!step.manualTheme) {
        const cur = await this.app.eval(`globalThis.__audit.S.theme().getState().preference`);
        if (cur !== theme) await this.t.setTheme(theme);
      }
      const timeout = step.timeout || 45000;
      let timer;
      await Promise.race([
        (async () => {
          await step.run(this.t);
          if (step.expect) await this.t.waitText(step.expect, 6000);
          await sleep(step.settle ?? 1200);
          Object.assign(entry, await this.shoot(step, theme));
          if (this.opts.touch) await this.measureTouch(step, theme);
        })(),
        new Promise((_, reject) => (timer = setTimeout(() => reject(new Error(`timed out after ${timeout} ms`)), timeout))),
      ]).finally(() => clearTimeout(timer));
    } catch (e) {
      entry.status = 'skipped';
      entry.reason = String(e.message || e).split('\n')[0].slice(0, 300);
    }
    if (step.after) {
      try {
        await Promise.race([step.after(this.t), sleep(15000).then(() => Promise.reject(new Error('cleanup timed out')))]);
      } catch (e) {
        entry.cleanup = String(e.message || e).slice(0, 200);
      }
    }
    entry.durationMs = Date.now() - t0;
    if (entry.cleanup) {
      entry.status = 'skipped';
      entry.reason ||= entry.cleanup;
    }
    await this.t.cleanup();
    if (entry.status !== 'ok') await this.recover(/timed out|not connected|CDP/.test(entry.reason));
    else await this.app.call('closeSheets').catch(() => {});
    return entry;
  }

  async main() {
    const opts = this.opts;
    const todo = selected(opts);
    if (opts.list) {
      for (const s of todo) console.log(`${s.id.padEnd(42)} ${s.area.padEnd(24)} ${s.how}`);
      return;
    }
    if (!todo.length) throw new Error('no audit steps selected');
    fs.mkdirSync(this.shots, { recursive: true });
    const started = Date.now();
    const themes = opts.theme === 'both' ? ['dark', 'light'] : [opts.theme];
    const themesOf = (step) => (step.themes || themes).filter((th) => themes.includes(th) || step.manualTheme);
    this.app = new App({ device: opts.device, metro: opts.metro, log: (...a) => this.log(...a) });
    await this.app.connect();
    this.log('attached to the selected simulator');
    this.t = new Ctx(this.app, this);
    this.session = new LocalSession(this.app.sim, [PORTS.comfy, PORTS.cloud]);
    try {
      await this.startStubs();
      this.t.ids = await this.session.start(this.app, opts.seed);
      if (opts.seed) await sleep(3000);
      this.log(opts.seed ? 'created a local fixture' : 'verified the existing local fixture');
      this.preference = this.session.fixture?.before.preference ?? await this.t.eval('globalThis.__audit.S.theme().getState().preference');
      await this.app.call('quiet');
      this.sinceReload = 0;
      for (const [i, step] of todo.entries()) {
        for (const theme of themesOf(step)) {
          const e = await this.runStep(step, theme);
          this.manifest.push(e);
          this.log(`${String(i + 1).padStart(3)}/${todo.length} ${e.status === 'ok' ? 'ok  ' : 'SKIP'} ${step.id}-${theme} ${(e.durationMs / 1000).toFixed(1)}s${e.reason ? ' ' + e.reason : ''}${e.warning ? ' (' + e.warning + ')' : ''}`);
        }
        if (++this.sinceReload >= opts.reloadEvery && i < todo.length - 1) await this.recover(true);
        this.writeManifest(started);
      }
    } finally {
      try {
        try {
          if (this.session.ids) {
            await this.t.cleanup();
            await this.session.verify(this.app);
            await this.t.open('/');
            if ((!opts.seed || opts.keepData) && this.preference) await this.app.call('setTheme', this.preference);
          }
        } finally {
          if (this.session.fixture && !opts.keepData) this.log(await this.session.finish(this.app));
        }
      } finally {
        await this.stopStubs();
        this.app.close();
      }
    }
    if (this.manifest.length) {
      this.writeManifest(started);
      buildReport(this.out);
      if (opts.touch) {
        const t = writeTouchReport(this.out, this.touch, { only: opts.only });
        this.log(`touch: ${t.total} tappables in ${t.shots} shots, ${t.small} under 44, ${t.tight} closer than 8. ${path.join(this.out, 'touch.md')}`);
      }
      const ok = this.manifest.filter((e) => e.status === 'ok').length;
      this.log(`done in ${((Date.now() - started) / 60000).toFixed(1)} min: ${ok} shots, ${this.manifest.length - ok} skipped. ${path.join(this.out, 'index.html')}`);
    }
  }
  writeManifest(started) {
    const file = path.join(this.out, 'manifest.json');
    const prev = this.opts.only && fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
    const keep = (prev.shots || []).filter((e) => !this.manifest.some((m) => m.id === e.id && m.theme === e.theme));
    const shots = [...keep, ...this.manifest].sort((a, b) => steps.findIndex((s) => s.id === a.id) - steps.findIndex((s) => s.id === b.id) || a.theme.localeCompare(b.theme));
    const run = { startedAt: new Date(started).toISOString(), durationMs: Date.now() - started, only: this.opts.only || null, shots: this.manifest.length };
    // A full run resets the history; an --only run is appended, and the header keeps the last full run's time.
    const runs = [...(prev.runs || []), run];
    const full = this.opts.only ? prev : { startedAt: run.startedAt, durationMs: run.durationMs };
    fs.writeFileSync(file, JSON.stringify({ device: this.opts.device, startedAt: full.startedAt, durationMs: full.durationMs, runs, shots }, null, 1));
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const runner = new Runner(parseArgs(process.argv.slice(2)));
  runner.main().then(
    () => process.exit(0),
    async (e) => {
      console.error('screen audit failed:', e.message);
      await runner.stopStubs().catch(() => {});
      process.exit(1);
    },
  );
}
