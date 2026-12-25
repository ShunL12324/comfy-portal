// Offline checks. Only the in-memory module registry, store predicates and route plans run here.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { perfHelpers } from '../perf/in-app.mjs';
import { parseArgs, scenario } from '../perf/nav-bench.mjs';
import { appHelpers } from './cdp.mjs';
import { Ctx } from './run.mjs';
import { seed } from './seed.mjs';
import { LocalSession } from './session.mjs';
import { steps } from './steps.mjs';

const ports = [8188, 8190];
const sim = { udid: 'test' };
const ids = { sid0: 's', sid1: 'office', sid2: 'local', wid0: 'w', harbour: 'big' };
const step = (id) => steps.find((item) => item.id.startsWith(id + '-'));

test('each shot has a distinct key and its route resolves in the current Expo tree', () => {
  const root = new URL('../../src/app/', import.meta.url);
  const paths = readdirSync(root, { recursive: true })
    .filter((file) => file.endsWith('.tsx') && !file.includes('_layout'))
    .map((file) => ('/' + file.slice(0, -4)).replace(/\/index$/, '') || '/');
  assert.equal(new Set(steps.map((s) => s.id)).size, steps.length);
  assert.match(readFileSync(new URL('index.tsx', root), 'utf8'), /StudioHome/);
  for (const { id, route, run } of steps) {
    const target = route
      .split(' ')[0]
      .replace(/^(\/environments\/\[id\])\/(models|extensions|workflows)$/, '$1/[resource]');
    assert.ok(paths.includes(target), id + ' has no route ' + route);
    assert.equal(typeof run, 'function', id);
  }
  assert.equal(step('00').route, '/');
  for (const s of steps.filter((s) => s.area === 'Agent')) assert.equal(s.route, '/agent');
});

function controls() {
  const log = [];
  const app = {
    eval: async () => ({ value: null }),
    waitFor: async () => true,
    call: async (fn, arg) => {
      if (fn === 'count') return 1;
      if (fn === 'go' || fn === 'push') log.push(arg);
      if (fn === 'press' || fn === 'typeInto') log.push(arg.re[0].replace(/^\^|\$$/g, ''));
    },
  };
  const t = new Ctx(app);
  t.ids = ids;
  t.sleep = async () => {};
  return { t, log };
}

test('conversation search and delete cancellation are reachable through the assistant in Settings', async () => {
  const { t, log } = controls();
  await step('10').run(t);
  const assistant = ['/', 'studio-settings', 'settings-ai-assistant', 'assistant-open'];
  assert.deepEqual(log.splice(0), [...assistant, 'agent-history', 'Search conversations']);
  await step('04').run(t);
  await step('04').after(t);
  assert.deepEqual(log, [...assistant, 'agent-title-menu', 'Delete conversation', 'sheet-cancel']);
});

test('the unconfigured assistant shot restores the conversation and provider without clearing keys', async () => {
  const { t, log } = controls();
  const provider = { endpointUrl: 'http://127.0.0.1:8190/v1' };
  const endpointKeys = { test: 'fixture' };
  const data = { ai: { provider, endpointKeys }, conv: { currentId: 'conv-1' } };
  const store = (name) => () => ({
    getState: () => data[name],
    setState: (value) => Object.assign(data[name], JSON.parse(JSON.stringify(value))),
  });
  const S = { ai: store('ai'), conv: store('conv') };
  t.app.eval = async (expression) => runInNewContext(expression, { __audit: { S } });
  await step('01').run(t);
  assert.equal(log.at(-1), 'conversation-new');
  assert.equal(data.ai.provider, null);
  data.conv.currentId = null;
  await t.cleanup();
  assert.equal(data.conv.currentId, 'conv-1');
  assert.deepEqual(data.ai.provider, provider);
  assert.equal(data.ai.endpointKeys, endpointKeys);
});

test('cleanup removes only the unmodified private copy and refuses a replacement with the same id', async () => {
  const { t, log } = controls();
  const sample = { id: 'example-qwen-image-2-1', environment: { name: 'Qwen' } };
  const original = { id: 'saved', name: 'Qwen Image 2.1 · Audit' };
  const items = new Map([[original.id, original]]);
  const state = {
    getEnvironment: (id) => items.get(id),
    addEnvironment: async (item) => {
      items.set('copy', { ...item, id: 'copy' });
      return 'copy';
    },
    removeEnvironment: async (id) => {
      assert.equal(log.at(-1), '/');
      items.delete(id);
    },
  };
  const A = {
    M: () => ({ BUILT_IN_ENVIRONMENTS: [sample] }),
    S: { env: () => ({ getState: () => state }) },
    patches: {},
  };
  t.app.job = async (body) => runInNewContext(`(async (A) => { ${body} })(A)`, { A });
  await step('77').run(t);
  assert.equal(log.at(-1), '/templates/copy');
  await t.cleanup();
  assert.deepEqual([...items.values()], [original]);
  await step('80').run(t);
  assert.equal(log.at(-1), '/environments/copy/models');
  const other = { ...items.get('copy') };
  items.set('copy', other);
  await assert.rejects(t.cleanup(), /refusing to remove/);
  assert.equal(items.get('copy'), other);
  assert.equal(items.get('saved'), original);
});

test('Studio opens Connections and Gallery, Settings opens Environments and About', async () => {
  const { t, log } = controls();
  await step('19').run(t);
  assert.deepEqual(log.splice(0), ['/', 'server-title-menu', 'server-actions-s', 'Edit connection']);
  await step('65').run(t);
  assert.deepEqual(log.splice(0), ['/', 'studio-gallery']);
  await step('85').run(t);
  assert.deepEqual(log.splice(0), [
    '/',
    'studio-settings',
    'settings-environments',
    'environments-search',
    'Search environments',
  ]);
  await step('112').run(t);
  assert.deepEqual(log, ['/', 'studio-settings', 'About Comfy Portal', 'Privacy policy']);
});

test('Run uses the node list, real editor, assistant parameter and history action', async () => {
  const { t, log } = controls();
  const path = '/workflow/s/run/w';
  await step('53').run(t);
  assert.deepEqual(log.splice(0), [
    '/',
    path,
    'run-browse-nodes',
    'Search by name or ID',
    'run-node-4',
    'model-selector',
  ]);
  await step('30').run(t);
  assert.deepEqual(log.splice(0), ['/', path, 'run-title-menu']);
  await step('49').run(t);
  assert.deepEqual(log.splice(0), ['/', { pathname: path, params: { ask: '1' } }]);
  await step('61').run(t);
  assert.deepEqual(log, ['/', path, 'run-history']);
});

// Replay through the audit's own press and search helpers. The rendered rows and pin state
// are separate so a stale Create screen or a misplaced pin cannot produce a passing shot.
function nodePanel(initial, fault) {
  const { t, log } = controls();
  const context = {};
  runInNewContext(`(${appHelpers})()`, context);
  const A = context.__audit;
  const state = {
    displays: { w: { pinnedIds: initial, bypassed: [] } },
    setBypassed: (key, id) => {
      state.displays[key].bypassed.push(id);
    },
  };
  A.S.display = () => ({ getState: () => state, setState: (patch) => Object.assign(state, patch) });
  t.app.eval = async (expr) => JSON.parse(JSON.stringify(runInNewContext(expr, context)));
  t.open = async (path) => log.push(path);
  t.blur = async () => {};
  t.until = async (test) => {
    const result = await test();
    assert.ok(result, 'wrong control or pin state');
    return result;
  };
  t.app.call = async (fn, ...args) => A[fn](...args);
  let screen = 'create';
  let query = '';
  let rows = initial;
  const fiber = (testID, props, parent) => ({ memoizedProps: { testID, ...props }, return: parent });
  const create = fiber('run-create');
  const go = (id, page) =>
    fiber(id, {
      onPress: () => {
        log.push(id);
        screen = page;
      },
    });
  A.fibers = () => {
    if (screen === 'create')
      return [
        create,
        go('generate-button', 'results'),
        go('run-browse-nodes', 'nodes'),
        fiber('run-pin-100', {}, fiber('unrelated')),
        ...rows.flatMap((id) => [fiber('run-pin-' + id, {}, create), fiber('run-pin-' + id, {}, create)]),
      ];
    const id = query.slice(1);
    const selection = state.displays.w;
    const pinned = selection.pinnedIds.includes(id);
    const title = id === '9' ? 'Save Image' : 'Detail';
    const label = pinned ? 'Unpin ' : 'Pin ';
    return [
      fiber('search', {
        placeholder: 'Search by name or ID',
        onChangeText: (text) => {
          log.push(text);
          query = text;
        },
      }),
      go('app-bar-back', 'create'),
      go('run-node-' + id, 'edit'),
      // The first match by name is a different node, even in a nested search.
      fiber('run-node-pin-' + id + '0', {
        accessibilityRole: 'button',
        accessibilityLabel: label + title,
        accessibilityState: { selected: pinned },
        onPress: () => assert.fail('targeted a namesake'),
      }),
      fiber('run-node-pin-' + id, {
        accessibilityRole: fault === 'role' ? 'text' : 'button',
        accessibilityLabel: fault === 'stale label' ? 'Pin ' + title : label + title,
        accessibilityState: {
          selected: fault === 'stale state' ? false : pinned,
          disabled: fault === 'disabled',
        },
        onPress: () => {
          log.push('pin:' + id);
          const pins = selection.pinnedIds;
          selection.pinnedIds = pinned ? pins.filter((pin) => pin !== id) : [id, ...pins];
          rows = [...selection.pinnedIds].reverse();
          if (fault === 'wrong id') rows[0] = '10';
          if (fault === 'extra') rows.push('19');
          if (fault === 'editor') screen = 'edit';
          if (fault === 'bypass') selection.bypassed = [];
        },
      }),
      ...(screen === 'edit'
        ? [
            fiber('run-node-pin', {
              accessibilityRole: 'button',
              accessibilityLabel: fault === 'editor action' ? 'Unpin node' : label + 'node',
            }),
            go('run-apply', 'nodes'),
          ]
        : []),
    ];
  };
  return { t, log, state };
}

test('Save Image returns to the original Create set, then the unpinned row opens for editing', async () => {
  const { t, log, state } = nodePanel(['11', '6', '3']);
  await step('40').run(t);
  const visit = ['run-browse-nodes', '#9'];
  const change = [...visit, 'pin:9', 'app-bar-back'];
  assert.deepEqual(log, ['/workflow/s/run/w', ...change, ...change, ...visit, 'run-node-9', 'run-apply']);
  assert.deepEqual(state.displays.w.pinnedIds, ['11', '6', '3']);
  assert.deepEqual(state.displays.w.bypassed, ['12', '17']);
  await t.cleanup();
  assert.equal(log.at(-1), '/');
  assert.equal(state.displays.w.bypassed.length, 0);
});

test('pinning one of two namesakes uses the full path for both empty and previously pinned local fixtures', async () => {
  for (const initial of [[], ['12:5:1', '12:5:2']]) {
    const { t, state, log } = nodePanel(initial);
    const before = JSON.stringify(state);
    await step('41').run(t);
    assert.deepEqual(log, ['/workflow/s/run/w', 'run-browse-nodes', '#12:5:1', 'pin:12:5:1', 'app-bar-back']);
    assert.deepEqual(state.displays.w.pinnedIds, initial.length ? ['12:5:2'] : ['12:5:1']);
    await t.cleanup();
    assert.equal(JSON.stringify(state), before);
  }
});

test('restoring a display preserves missing, empty and explicitly cleared choices', async () => {
  const { t, state } = nodePanel([]);
  state.displays = { assigned: { pinnedIds: [], bypassed: ['17'] }, inherited: { bypassed: [] } };
  const before = JSON.stringify(state);
  await t.save('display', 'displays', {});
  assert.equal(Object.keys(state.displays).length, 0);
  await t.cleanup();
  assert.equal(JSON.stringify(state), before);
});

test('invalid pin actions, changed Bypass or a mismatched Create set fails and still restores settings', async () => {
  for (const [fault, reason] of [
    ['editor', /pin state/],
    ['editor action', /pin state/],
    ['stale label', /pin state/],
    ['stale state', /pin state/],
    ['disabled', /pin state/],
    ['role', /pin state/],
    ['wrong id', /Create pins/],
    ['extra', /Create pins/],
    ['bypass', /changed Bypass/],
  ]) {
    const { t, state } = nodePanel(['11', '6', '3'], fault);
    const before = JSON.stringify(state);
    await assert.rejects(step('40').run(t), reason);
    await t.cleanup();
    assert.equal(JSON.stringify(state), before);
  }
});

test('navigation profiles start and finish at Studio and include the separate agent screen', () => {
  const plan = (name) => scenario(parseArgs(['--rounds', '1', '--scenario', name]), ids);
  assert.deepEqual(
    plan('nav').steps.map((s) => s.page),
    ['/servers', '/explore', '/gallery', '/agent', '/settings', '/'],
  );
  assert.equal(plan('nav').start, '');
  assert.deepEqual(
    plan('run').steps.map((s) => s.link),
    ['workflow/s/run/big', ''],
  );
  assert.throws(() => plan('display'), /scenario/);
  for (const value of ['1', '3,3', '0,1', '8080,8091', '80,65536', '8080,abc']) {
    assert.throws(() => parseArgs(['--stub-ports', value]));
  }
});

test('the Nodes census counts distinct mounted pin buttons without the editor or the home rows', () => {
  const ids = ['run-node-pin', 'run-pin-8', 'run-node-pin-8', 'run-node-pin-8', 'run-node-pin-40:8'];
  const current = ids.reduce((child, testID) => ({ tag: 5, memoizedProps: { testID }, child }), null);
  const scope = { __REACT_DEVTOOLS_GLOBAL_HOOK__: { onCommitFiberRoot() {}, getFiberRoots: () => [{ current }] } };
  runInNewContext(`(${perfHelpers})()`, scope);
  assert.equal(scope.__perf.census([], true).nodePinButtons, 2);
  assert.equal(scope.__perf.census().nodePinButtons, undefined);
});

test('the Nodes benchmark calls the Run list hooks in both rounds without React DevTools', () => {
  const options = parseArgs(['--rounds', '2', '--mode', 'prod', '--scenario', 'nodes']);
  assert.equal(options.gap, 2500);
  const plan = scenario(options, ids);
  assert.equal(plan.before, '');
  assert.equal(plan.start, 'workflow/s/run/big');
  const log = [];
  const runNodes = { open: () => log.push('open'), close: () => log.push('close') };
  for (const action of plan.steps) runInNewContext(action.act, { __perfHooks: { runNodes } });
  assert.deepEqual(log, ['open', 'close', 'open', 'close']);
  assert.deepEqual(
    plan.steps.map((s) => s.page),
    log,
  );
  assert.deepEqual(
    plan.steps.map((s) => s.round),
    [1, 1, 2, 2],
  );
});

test('the clipboard stub intercepts both directions, restores both methods and refuses an unpatchable export', async () => {
  const scope = {};
  runInNewContext(`(${appHelpers})()`, scope);
  const A = scope.__audit;
  const original = () => assert.fail('real clipboard touched');
  const target = { getStringAsync: original, setStringAsync: original };
  A.M = () => target;
  A.mockClipboard('fixture text');
  assert.equal(await target.getStringAsync(), 'fixture text');
  assert.equal(await target.setStringAsync('copy'), true);
  A.restoreClipboard();
  assert.equal(target.getStringAsync, original);
  assert.equal(target.setStringAsync, original);
  Object.freeze(target);
  assert.throws(() => A.mockClipboard(''), /isolate/);
  const env = { useEnvironmentRead: {}, useEnvironmentStore: {} };
  A.M = () => env;
  assert.equal(A.S.env(), env.useEnvironmentStore);
  const nodes = { useNodeRead: {}, useNodeDisplayStore: {} };
  A.M = () => nodes;
  assert.equal(A.S.display(), nodes.useNodeDisplayStore);
});

// The e2e suite covers fresh seeding and restoration. Exercise both tools' additional reuse checks here.
function borrowed() {
  const key = 'ai.openai-compatible.e2e-' + 'a'.repeat(32);
  const state = {
    servers: {
      servers: [
        { id: 's', name: 'Studio 4090', host: '127.0.0.1', port: 8188 },
        { id: 'office', host: 'localhost', port: 8190 },
        { id: 'local', host: '127.0.0.1', port: 8190 },
      ],
    },
    keys: { ready: true, entries: { [key]: {} } },
    ai: { provider: { endpointUrl: 'http://127.0.0.1:8190/v1' }, endpointKeys: { sample: key } },
    env: { environments: [{ exampleId: 'example-qwen-image-2-1' }] },
    workflows: {
      workflow: [
        { id: 'wrong', serverId: 'office', name: 'Harbour 50 nodes · subgraphs' },
        { id: 'big', serverId: 's', name: 'Harbour 50 nodes · subgraphs' },
        { id: 'w', serverId: 's', name: 'Lighthouse SDXL + Upscale' },
        { id: 'c', serverId: 's', name: 'Cabin SD1.5 batch' },
      ],
    },
  };
  const store = (name) => ({ persist: { hasHydrated: () => true }, getState: () => state[name] });
  const S = new Proxy({}, { get: (_, name) => () => store(name) });
  const evaluate = async (expr) => JSON.parse(JSON.stringify(runInNewContext(expr, { __audit: { S, store } })));
  const app = { sim, waitFor: evaluate, eval: evaluate, job: () => assert.fail('cannot write borrowed data') };
  return { app, state, session: new LocalSession(sim, ports) };
}

test('a borrowed fixture checks connection and workflow identity on every reload and is never removed', async () => {
  const { app, state, session } = borrowed();
  assert.deepEqual(await session.start(app, false), ids);
  state.env.environments.push({ name: 'local entry' });
  await assert.rejects(session.verify(app), /saved environments/);
  state.env.environments.pop();
  state.workflows.workflow[1].id = 'changed';
  await assert.rejects(session.verify(app), /changed/);
  await assert.rejects(session.verify({ ...app, sim: { udid: 'other' } }), /different simulator/);
  await session.finish(app);
});

test('no name-based reset, no seed without a slot, no cleanup after a refused start', async () => {
  const { app, state, session } = borrowed();
  await assert.rejects(seed(app, { comfyPort: 8188, cloudPort: 8190 }), /slot/);
  await assert.rejects(session.start(app, true), /existing data/);
  await session.finish(app);
  state.env.environments = [{ name: 'Qwen Image 2.1 · Example' }];
  await assert.rejects(session.start(app, false), /saved environments/);
  state.env.environments = [];
  state.workflows.workflow.push({ ...state.workflows.workflow[1] });
  await assert.rejects(session.start(app, false), /ambiguous/);
  state.keys.entries = {};
  await assert.rejects(session.start(app, false), /local e2e fixture/);
  await session.finish(app);
});
