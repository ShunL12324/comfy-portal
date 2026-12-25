/* global __r, __REACT_DEVTOOLS_GLOBAL_HOOK__ -- app runtime globals used inside Runtime.evaluate. */
// Drives the Comfy Portal dev build in the iOS Simulator through Metro's inspector (CDP Runtime.evaluate).
// Safety: it only attaches to a target whose app sandbox lives under the booted simulator's CoreSimulator
// directory, so it can never drive a physical iPhone that happens to share the device name.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const exec = promisify(execFile);
const require = createRequire(new URL('../../package.json', import.meta.url));
const WS = require('ws');

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** The booted simulator called `name`, or an error listing what is booted. */
export async function findSimulator(name) {
  const { stdout } = await exec('xcrun', ['simctl', 'list', 'devices', 'booted', '-j']);
  const booted = Object.values(JSON.parse(stdout).devices)
    .flat()
    .filter((d) => d.state === 'Booted');
  const sim = booted.find((d) => d.name === name);
  if (!sim) throw new Error(`No booted simulator named "${name}". Booted: ${booted.map((d) => d.name).join(', ') || 'none'}`);
  return sim;
}

async function listTargets(metro) {
  const res = await fetch(`http://${metro}/json/list`, { signal: AbortSignal.timeout(4000) });
  return res.json();
}

/** Serialises a RegExp (or string, matched exactly, case-insensitive) for the in-app helpers. */
export const pat = (m) =>
  m instanceof RegExp ? { re: [m.source, m.flags] } : { re: ['^' + String(m).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$', 'i'] };

export class App {
  constructor({ device = 'iPhone 17 Pro', metro = '127.0.0.1:8081', log = console.log } = {}) {
    Object.assign(this, { device, metro, log });
    this.msgId = 0;
    this.pending = new Map();
  }

  async connect({ waitMs = 60000 } = {}) {
    this.sim = await findSimulator(this.device);
    const deadline = Date.now() + waitMs;
    let lastError;
    for (;;) {
      try {
        if (await this.attach()) break;
      } catch (e) {
        lastError = e;
      }
      if (Date.now() > deadline)
        throw lastError || new Error(`No Metro inspector target for simulator "${this.device}" on ${this.metro}. Is the dev build running?`);
      await sleep(1000);
    }
    await this.install();
  }

  /**
   * Tries every inspector target named like the simulator, newest first, and keeps the first one whose app sandbox is
   * inside this simulator's CoreSimulator folder. A physical iPhone with the same name fails that check and is dropped.
   */
  async attach() {
    const list = (await listTargets(this.metro)).filter((t) => t.deviceName === this.device && t.webSocketDebuggerUrl).reverse();
    let refused;
    for (const t of list) {
      try {
        this.target = t;
        await this.open(t.webSocketDebuggerUrl);
        await this.assertSimulator();
        return true;
      } catch (e) {
        if (/not a simulator|refus/i.test(String(e.message))) refused = e;
        try {
          this.ws?.close();
        } catch {}
        this.ws = null;
      }
    }
    if (refused && list.length) throw refused;
    return false;
  }

  /** Metro only accepts debugger connections from an origin it considers local; that can be the LAN address. */
  originCandidates() {
    const port = this.metro.split(':')[1] || '8081';
    const ips = Object.values(os.networkInterfaces())
      .flat()
      .filter((i) => i && i.family === 'IPv4')
      .map((i) => i.address);
    return [...new Set([this.origin, `http://${this.metro}`, `http://localhost:${port}`, ...ips.map((ip) => `http://${ip}:${port}`)].filter(Boolean))];
  }

  async open(url) {
    let lastError;
    for (const origin of this.originCandidates()) {
      try {
        await this.openWith(url, origin);
        const r = await this.send('Runtime.evaluate', { expression: '1+1', returnByValue: true }, 2500);
        if (r.result?.result?.value === 2) {
          this.origin = origin;
          return;
        }
      } catch (e) {
        lastError = e;
      }
      try {
        this.ws?.close();
      } catch {}
      this.ws = null;
    }
    throw new Error('could not attach to the inspector: ' + (lastError?.message || 'no origin accepted'));
  }

  openWith(url, origin) {
    return new Promise((resolve, reject) => {
      const ws = new WS(url, { origin });
      const timer = setTimeout(() => reject(new Error('inspector connect timeout')), 5000);
      ws.on('open', () => {
        clearTimeout(timer);
        this.ws = ws;
        resolve();
      });
      ws.on('error', (e) => {
        clearTimeout(timer);
        reject(e);
      });
      ws.on('message', (data) => {
        const m = JSON.parse(String(data));
        if (m.id && this.pending.has(m.id)) {
          this.pending.get(m.id)(m);
          this.pending.delete(m.id);
        }
      });
      ws.on('close', () => {
        if (this.ws === ws) this.ws = null;
      });
    });
  }

  send(method, params = {}, timeout = 8000) {
    if (!this.ws) return Promise.reject(new Error('inspector not connected'));
    return new Promise((resolve, reject) => {
      const id = ++this.msgId;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP ${method} timed out after ${timeout} ms`));
      }, timeout);
      this.pending.set(id, (m) => {
        clearTimeout(timer);
        resolve(m);
      });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  /** Evaluates `expr` (an expression) in the app and returns its JSON value. Never awaits app promises. */
  async eval(expr, timeout = 8000) {
    const wrapped = `(() => { try { const v = (${expr}); return JSON.stringify({ ok: true, v: v === undefined ? null : v }); } catch (e) { return JSON.stringify({ ok: false, e: String((e && e.stack) || e).slice(0, 800) }); } })()`;
    const reply = await this.send('Runtime.evaluate', { expression: wrapped, returnByValue: true }, timeout);
    if (reply.result?.exceptionDetails) throw new Error('eval exception: ' + JSON.stringify(reply.result.exceptionDetails).slice(0, 500));
    const raw = reply.result?.result?.value;
    if (typeof raw !== 'string') throw new Error('eval returned no value');
    const out = JSON.parse(raw);
    if (!out.ok) throw new Error(out.e);
    return out.v;
  }

  /** Calls `__audit.<fn>(...args)` in the app. */
  call(fn, ...args) {
    return this.eval(`globalThis.__audit.${fn}(...${JSON.stringify(args)})`);
  }

  /** Starts an async in-app job and polls for its result, so no CDP call waits on a long promise. */
  async job(source, timeout = 30000) {
    const name = 'j' + Date.now() + Math.random().toString(36).slice(2, 6);
    await this.eval(`globalThis.__audit.startJob(${JSON.stringify(name)}, async (A) => { ${source} })`);
    const deadline = Date.now() + timeout;
    for (;;) {
      const j = await this.eval(`globalThis.__audit.jobs[${JSON.stringify(name)}]`);
      if (j && j.state === 'done') return j.value;
      if (j && j.state === 'error') throw new Error(j.error);
      if (Date.now() > deadline) throw new Error(`job timed out after ${timeout} ms`);
      await sleep(300);
    }
  }

  async waitFor(expr, timeout = 8000, interval = 250) {
    const deadline = Date.now() + timeout;
    let last;
    for (;;) {
      try {
        last = await this.eval(expr, 4000);
        if (last) return last;
      } catch (e) {
        last = String(e.message);
      }
      if (Date.now() > deadline) throw new Error(`waitFor(${expr.slice(0, 120)}) timed out (${String(last).slice(0, 120)})`);
      await sleep(interval);
    }
  }

  /** Refuses to continue unless the app's sandbox is inside the booted simulator chosen by name. */
  async assertSimulator() {
    const doc = await this.eval(
      `(() => { const m = globalThis.expo && globalThis.expo.modules; const f = m && (m.FileSystem || m.ExponentFileSystem); return f && (f.documentDirectory || (f.Paths && f.Paths.document && String(f.Paths.document.uri))); })()`,
    );
    const marker = `/CoreSimulator/Devices/${this.sim.udid}/`;
    if (!doc || !String(doc).includes(marker))
      throw new Error(`Refusing to drive target "${this.target.title}": its sandbox (${doc}) is not inside simulator ${this.sim.udid}.`);
  }

  async install() {
    await this.eval(`(${appHelpers.toString()})()`);
    await this.call('quiet');
  }

  /** Reloads the JS bundle and reattaches (persisted store state survives; runtime patches do not). */
  /** Quits the app and opens it on this Metro in the dev client (a fresh app never inherits a dropped inspector). */
  async relaunch() {
    const url = `exp+comfy-portal://expo-development-client/?url=${encodeURIComponent(`http://${this.metro}`)}`;
    await exec('xcrun', ['simctl', 'terminate', this.sim.udid, 'com.sillyl12324.comfy-portal']).catch(() => {});
    await exec('xcrun', ['simctl', 'openurl', this.sim.udid, url]);
    await sleep(4000);
  }

  async reload() {
    const before = this.target.id;
    try {
      await this.eval(`globalThis.__audit.reloadApp()`, 3000);
    } catch {}
    try {
      this.ws?.close();
    } catch {}
    this.ws = null;
    await sleep(2500);
    // A dev client on SDK 57 can drop its inspector page on an in-app reload and never register a new one. Past
    // `relaunchAt` the app is started afresh on the same Metro instead, as scripts/perf/nav-bench.mjs does.
    const relaunchAt = Date.now() + 20000;
    let relaunched = false;
    const deadline = Date.now() + 120000;
    for (;;) {
      try {
        if (await this.attach()) {
          const ok = await this.eval(`!!(globalThis.__r && globalThis.__REACT_DEVTOOLS_GLOBAL_HOOK__ && globalThis.__REACT_DEVTOOLS_GLOBAL_HOOK__.getFiberRoots(1).size)`);
          if (ok) break;
        }
      } catch {}
      if (!relaunched && Date.now() > relaunchAt) {
        relaunched = true;
        this.log('reload: no inspector target yet; relaunching the app on', this.metro);
        await this.relaunch().catch((e) => this.log('relaunch failed', e.message));
      }
      if (Date.now() > deadline) throw new Error(`reload: app did not come back (was ${before})`);
      await sleep(1000);
    }
    await this.install();
    await sleep(1500);
    await this.call('quiet');
  }

  close() {
    try {
      this.ws?.close();
    } catch {}
  }

  // Screenshots ---------------------------------------------------------------------------------

  /** Captures the simulator screen; writes the full PNG to `full` and a copy scaled to `maxPx` to `out`. */
  async screenshot(full, out, maxPx = 1310) {
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.mkdirSync(path.dirname(out), { recursive: true });
    await exec('xcrun', ['simctl', 'io', this.sim.udid, 'screenshot', '--type=png', full], { timeout: 15000 });
    await exec('sips', ['-Z', String(maxPx), full, '--out', out], { timeout: 15000 });
  }
}

/** Brightest of six samples down the left edge (0-255). Light pages and light sheets read above ~150. */
export async function edgeBrightness(png) {
  const bmp = path.join(os.tmpdir(), `screen-audit-${process.pid}.bmp`);
  await exec('sips', ['-s', 'format', 'bmp', '-Z', '120', png, '--out', bmp], { timeout: 10000 });
  const b = fs.readFileSync(bmp);
  const offset = b.readUInt32LE(10);
  const w = b.readInt32LE(18);
  const hRaw = b.readInt32LE(22);
  const h = Math.abs(hRaw);
  const bpp = b.readUInt16LE(28) / 8;
  const stride = Math.ceil((w * bpp) / 4) * 4;
  const lum = (x, y) => {
    const row = hRaw < 0 ? y : h - 1 - y;
    const o = offset + row * stride + x * bpp;
    return (b[o] + b[o + 1] + b[o + 2]) / 3; // B, G, R in either order; alpha is ignored
  };
  return Math.max(...[0.1, 0.2, 0.3, 0.5, 0.7, 0.9].map((f) => lum(1, Math.floor(h * f))));
}

/**
 * Installed into the app as globalThis.__audit. Runs inside Hermes, not Node: it reads the React fiber tree
 * through the DevTools hook and the module registry through Metro's __r. It never edits app code.
 */
export function appHelpers() {
  const A = (globalThis.__audit = globalThis.__audit || {});
  A.jobs = A.jobs || {};
  A.patches = A.patches || {};
  const mods = () => __r.getModules();
  A.M = (p) => {
    for (const [id, m] of mods()) if (m.verboseName === p) return __r(id);
  };
  A.store = (p) => {
    const m = A.M(p);
    return m && Object.values(m).find((v) => v && typeof v.getState === 'function' && typeof v.setState === 'function');
  };
  A.S = {
    servers: () => A.store('src/features/server/stores/server-store.ts'),
    workflows: () => A.store('src/features/workflow/stores/workflow-store.ts'),
    media: () => A.store('src/features/gallery/stores/media-store.ts'),
    ai: () => A.store('src/features/ai-assistant/stores/ai-assistant-store.ts'),
    chat: () => A.store('src/features/ai-assistant/stores/chat-session-store.ts'),
    conv: () => A.store('src/features/ai-assistant/stores/agent-conversation-store.ts'),
    // The module also exports the read phase, which is a separate store without any records.
    env: () => A.M('src/features/cloud/stores/environment-store.ts')?.useEnvironmentStore,
    keys: () => A.store('src/features/keys/stores/key-index-store.ts'),
    display: () => A.M('src/features/workflow/stores/node-display-store.ts')?.useNodeDisplayStore,
    jobs: () => A.store('src/features/generation/stores/pending-jobs-store.ts'),
    theme: () => A.store('src/store/theme.ts'),
  };
  A.exportsWith = (key) => {
    for (const m of mods().values()) {
      const e = m && m.publicModule && m.publicModule.exports;
      if (e && e[key]) return e;
    }
  };
  A.router = () => A.exportsWith('router').router;
  A.route = () => {
    for (const m of mods().values()) {
      const e = m && m.publicModule && m.publicModule.exports;
      if (e && e.store && typeof e.store.getRouteInfo === 'function') return e.store.getRouteInfo().pathname;
    }
  };
  A.startJob = (name, fn) => {
    A.jobs[name] = { state: 'pending' };
    Promise.resolve()
      .then(() => fn(A))
      .then((value) => (A.jobs[name] = { state: 'done', value: value === undefined ? null : value }))
      .catch((e) => (A.jobs[name] = { state: 'error', error: String((e && e.stack) || e).slice(0, 600) }));
    return name;
  };

  // Fiber tree -----------------------------------------------------------------------------------
  A.fibers = () => {
    const out = [];
    for (const root of __REACT_DEVTOOLS_GLOBAL_HOOK__.getFiberRoots(1)) {
      const stack = [root.current];
      while (stack.length) {
        const f = stack.pop();
        out.push(f);
        if (f.sibling) stack.push(f.sibling);
        if (f.child) stack.push(f.child);
      }
    }
    return out;
  };
  // Read the mounted rows, not the store that was supposed to produce them. The wrapper and its host
  // can carry the same testID. Only count pins under Create, never a mark or row in the overlaid list.
  A.homePins = () => {
    const ids = new Set();
    let mounted = false;
    for (const f of A.fibers()) {
      const key = f.memoizedProps?.testID;
      if (key === 'run-create') mounted = true;
      if (typeof key !== 'string' || !key.startsWith('run-pin-')) continue;
      for (let parent = f.return; parent; parent = parent.return) {
        if (parent.memoizedProps?.testID === 'run-create') {
          ids.add(key.slice('run-pin-'.length));
          break;
        }
      }
    }
    return mounted ? [...ids].sort() : null;
  };
  // The list stays mounted behind the editor. Match the active surface and the entire node ID,
  // including subgraphs. Two nodes with the same title must never share a target.
  A.nodePinned = (id) => {
    const controls = A.fibers().map((f) => f.memoizedProps);
    const editing = controls.some((p) => p?.testID === 'run-apply');
    if (editing !== (id === undefined)) return null;
    const key = editing ? 'run-node-pin' : 'run-node-pin-' + id;
    const pin = controls.find((p) => p?.testID === key && p.accessibilityRole === 'button');
    if (!pin || pin.disabled || pin.accessibilityState?.disabled) return null;
    const label = pin.accessibilityLabel;
    if (editing) return label === 'Unpin node' ? true : label === 'Pin node' ? false : null;
    const selected = pin.accessibilityState?.selected;
    const action = selected ? 'Unpin ' : 'Pin ';
    return typeof selected === 'boolean' && label?.startsWith(action) && label.length > action.length ? selected : null;
  };
  A.textOf = (f, depth = 40) => {
    const a = [];
    const walk = (n, d) => {
      if (!n || d > depth) return;
      if (typeof n.memoizedProps === 'string') a.push(n.memoizedProps);
      for (let c = n.child; c; c = c.sibling) walk(c, d + 1);
    };
    walk(f, 0);
    const h = a.length / 2;
    if (a.length && a.length % 2 === 0 && a.slice(0, h).join('|') === a.slice(h).join('|')) a.length = h;
    return a.join(' ').trim();
  };
  A.texts = () =>
    A.fibers()
      .filter((f) => f.tag === 6 && typeof f.memoizedProps === 'string')
      .map((f) => f.memoizedProps);
  A.labels = () => [...new Set(A.fibers().map((f) => f.memoizedProps && f.memoizedProps.accessibilityLabel).filter(Boolean))];
  const rx = (p) => (p ? new RegExp(p.re[0], p.re[1]) : null);
  A.hasText = (p) => {
    const re = rx(p);
    return A.texts().some((t) => re.test(t)) || A.labels().some((t) => re.test(t));
  };
  A.candidates = (p, opts = {}) => {
    const re = rx(p);
    const within = rx(opts.contains);
    const handler = opts.long ? 'onLongPress' : 'onPress';
    const fs = A.fibers().filter((f) => f.memoizedProps && typeof f.memoizedProps[handler] === 'function');
    let c = fs.filter((f) => re.test(f.memoizedProps.accessibilityLabel || '') || re.test(f.memoizedProps.testID || ''));
    if (!c.length) {
      c = fs.filter((f) => re.test(A.textOf(f)));
      c.sort((a, b) => A.textOf(a).length - A.textOf(b).length);
    }
    if (within) c = c.filter((f) => within.test(A.textOf(f)));
    return c;
  };
  A.press = (p, opts = {}) => {
    const c = A.candidates(p, opts);
    if (!c.length) throw new Error('not found: ' + p.re[0]);
    const f = opts.last ? c[c.length - 1] : c[opts.index || 0];
    const ev = { nativeEvent: { pageX: 200, pageY: 400, locationX: 10, locationY: 10 }, persist() {}, preventDefault() {}, stopPropagation() {} };
    f.memoizedProps[opts.long ? 'onLongPress' : 'onPress'](ev);
    return (f.memoizedProps.accessibilityLabel || A.textOf(f, 12)).slice(0, 60) + ' (' + c.length + ')';
  };
  A.count = (p, opts = {}) => A.candidates(p, opts).length;
  /**
   * Chooses a row of an iOS 26 system menu (`NativeMenu`) without opening it: the rows' handlers are JS props, the
   * menu itself is UIKit and can't be pressed or captured from here. Only reaches what the row opens (a confirm).
   */
  A.menuItem = (menuP, itemP) => {
    const mre = rx(menuP);
    const ire = rx(itemP);
    const menu = A.fibers().find((f) => f.memoizedProps && Array.isArray(f.memoizedProps.sections) && mre.test(f.memoizedProps.label || ''));
    if (!menu) throw new Error('no system menu ' + menuP.re[0]);
    const item = menu.memoizedProps.sections.flat().find((i) => ire.test(i.label || ''));
    if (!item) throw new Error('no menu row ' + itemP.re[0]);
    item.onPress();
    return item.label;
  };
  A.inputs = (p) => {
    const re = rx(p);
    return A.fibers().filter(({ memoizedProps: props }) =>
      props && [props.testID, props.accessibilityLabel, props.placeholder].some((value) => typeof value === 'string' && re.test(value)),
    );
  };
  A.typeInto = (p, text, opts = {}) => {
    const c = A.inputs(p).filter((f) => typeof f.memoizedProps.onChangeText === 'function');
    if (!c.length) throw new Error('no input matching ' + p.re[0]);
    (opts.last ? c[c.length - 1] : c[0]).memoizedProps.onChangeText(text);
    return 'typed';
  };
  A.focus = (p, opts = {}) => {
    const hosts = A.inputs(p).filter((f) => f.tag === 5);
    const h = opts.last ? hosts[hosts.length - 1] : hosts[opts.index || 0];
    const pi = h && h.stateNode && (h.stateNode.canonical ? h.stateNode.canonical.publicInstance : h.stateNode);
    if (!pi || !pi.focus) throw new Error('no focusable input ' + p.re[0]);
    pi.focus();
    return 'focused';
  };
  A.blur = () => {
    const K = A.M('node_modules/react-native/Libraries/Components/Keyboard/Keyboard.js');
    (K.default || K).dismiss();
    return 'blurred';
  };
  A.scrollers = () => {
    const out = [];
    for (const f of A.fibers()) {
      for (const o of [f.ref && f.ref.current, f.tag === 1 ? f.stateNode : null])
        if (o && (typeof o.scrollToOffset === 'function' || typeof o.scrollTo === 'function') && !out.includes(o)) out.push(o);
    }
    return out;
  };
  /** Scrolls the list with this testID, or scroller number `i` (negative counts from the end). */
  A.scroll = (which, y) => {
    let s;
    if (typeof which === 'string') {
      const f = A.fibers().find((x) => x.memoizedProps && x.memoizedProps.testID === which && x.stateNode && (x.stateNode.scrollTo || x.stateNode.scrollToOffset));
      s = f && f.stateNode;
      if (!s) s = A.scrollers().find((o) => o.props && o.props.testID === which);
    } else {
      const all = A.scrollers();
      s = all[which < 0 ? all.length + which : which];
    }
    if (!s) throw new Error('no scroller ' + which);
    if (s.scrollToOffset) s.scrollToOffset({ offset: y, animated: false });
    else s.scrollTo({ y, animated: false });
    return 'scrolled';
  };
  const nameOf = (f) => {
    const t = f.type;
    return t && (t.displayName || t.name || (t.render && (t.render.displayName || t.render.name)) || (t.type && (t.type.displayName || t.type.name)));
  };
  // gorhom's BottomSheetModal keeps `{ mount }` in its first hook; only mounted (presented) modals are dismissed.
  const presentedModals = () =>
    A.fibers().filter((f) => nameOf(f) === 'BottomSheetModal' && f.memoizedState && f.memoizedState.memoizedState && f.memoizedState.memoizedState.mount === true);
  /** Dismisses only presented gorhom modals (an unpresented modal renders no child). Dismissing every ref breaks later presents. */
  A.closeSheets = () => {
    let n = 0;
    for (const f of A.fibers()) {
      const p = f.memoizedProps;
      if (p && p.open === true && typeof p.onClose === 'function') {
        p.onClose();
        n++;
      } else if (p && p.isOpen === true && typeof p.onClose === 'function') {
        p.onClose();
        n++;
      }
    }
    for (const f of presentedModals()) {
      let r = f;
      while (r && !(r.ref && r.ref.current && r.ref.current.dismiss)) r = r.return;
      try {
        r.ref.current.dismiss();
        n++;
      } catch {}
    }
    for (const f of A.fibers())
      if (f.memoizedProps && f.memoizedProps.accessibilityLabel === 'Close menu' && typeof f.memoizedProps.onPress === 'function') {
        f.memoizedProps.onPress();
        n++;
        break;
      }
    return n;
  };
  A.setTheme = (p) => {
    A.S.theme().getState().setPreference(p);
    return p;
  };
  A.restoreClipboard = () => {
    const patch = A.patches.clipboard;
    if (!patch) return;
    Object.defineProperties(patch.target, patch.original);
    delete A.patches.clipboard;
  };
  A.mockClipboard = (text) => {
    A.restoreClipboard();
    const target = A.M('node_modules/expo-clipboard/build/Clipboard.js');
    const getStringAsync = async () => text;
    const setStringAsync = async () => true;
    const original = {};
    for (const method of ['getStringAsync', 'setStringAsync']) {
      const descriptor = target && Object.getOwnPropertyDescriptor(target, method);
      if (!descriptor?.configurable) throw new Error('cannot isolate the clipboard');
      original[method] = descriptor;
    }
    A.patches.clipboard = { target, original };
    try {
      Object.defineProperties(target, {
        getStringAsync: { value: getStringAsync, configurable: true },
        setStringAsync: { value: setStringAsync, configurable: true },
      });
      if (target.getStringAsync !== getStringAsync || target.setStringAsync !== setStringAsync)
        throw new Error('cannot isolate the clipboard');
    } catch (error) {
      A.restoreClipboard();
      throw error;
    }
    return true;
  };
  A.go = (p) => {
    A.router().navigate(p);
    return p;
  };
  A.push = (p) => {
    A.router().push(p);
    return p;
  };
  A.replace = (p) => {
    A.router().replace(p);
    return p;
  };
  A.dismissAll = () => {
    try {
      // Only with something to dismiss: on the root stack it logs a POP_TO_TOP warning in Metro.
      if (A.router().canDismiss()) A.router().dismissAll();
    } catch {}
    return A.route();
  };
  /** Hides the Expo dev menu (it pops up after a reload) and the LogBox overlay. */
  A.quiet = () => {
    try {
      const L = A.M('node_modules/react-native/Libraries/LogBox/LogBox.js');
      const lb = L && (L.default || L);
      lb.clearAllLogs();
      lb.ignoreAllLogs(true);
    } catch {}
    const D = globalThis.expo && globalThis.expo.modules && globalThis.expo.modules.ExpoDevMenu;
    try {
      D && D.closeMenu && D.closeMenu();
    } catch {}
    try {
      D && D.hideMenu && D.hideMenu();
    } catch {}
    return 'quiet';
  };
  A.reloadApp = () => {
    const D = A.M('node_modules/react-native/Libraries/Utilities/DevSettings.js');
    setTimeout(() => (D.default || D).reload(), 50);
    return 'reloading';
  };
  return 'installed';
}
