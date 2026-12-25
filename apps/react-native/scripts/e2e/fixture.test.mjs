// Run the same in-app expressions against memory only. No Metro, simulator, network, files or keychain.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { prepareFixture, restoreFixture, seededIds, seedFixture, waitForFixtureStores } from './fixture.mjs';

const ports = [8288, 8290];

function simulator() {
  const state = {
    servers: {
      servers: [],
      addServer: (s) => {
        const id = 'server-' + state.servers.servers.length;
        state.servers.servers.push({ ...s, id });
        return id;
      },
      refreshServers() {},
    },
    workflows: {
      workflow: [],
      assets: [],
      bindings: [],
      hiddenServerWorkflows: {},
      lastServerSync: {},
      addWorkflow(w) {
        const id = 'workflow-' + this.workflow.length;
        this.workflow.push({ ...w, id });
        this.assets.push({ id });
        this.bindings.push({ id, assetId: id, serverId: w.serverId });
      },
    },
    keys: { entries: {}, ready: true, unreadable: false },
    ai: {
      provider: null,
      customPrompt: '',
      endpointKeys: {},
      setProvider(provider, key) {
        this.provider = provider;
        this.endpointKeys[provider.endpointUrl] = key;
      },
    },
    chat: {
      sessions: {},
      setMessages(scope, id, messages) {
        this.sessions[scope + ':' + id] = { messages };
      },
    },
    conv: {
      currentId: 'prior',
      open(id) {
        this.currentId = id;
      },
    },
    env: { environments: [{ name: 'Custom · Example', extensions: ['untouched'] }] },
    studio: { selectedId: 'prior', recent: { previous: 'a' }, pinned: ['old'] },
    theme: { preference: 'system' },
    inbox: { inbox: {} },
    media: { assets: [] },
    display: { displays: {} },
    jobs: { jobs: [] },
  };
  const keyWrites = [];
  const modules = {
    'src/features/keys/services/keys.ts': {
      storeKey(id) {
        keyWrites.push(['put', id]);
        state.keys.entries[id] = {};
      },
      removeKey(id) {
        keyWrites.push(['delete', id]);
        delete state.keys.entries[id];
      },
    },
    'src/services/image-storage.ts': {
      saveGeneratedMedia({ serverId, mediaUrl }) {
        state.media.assets.push({ serverId, path: mediaUrl, id: String(state.media.assets.length) });
      },
      deleteGeneratedMedia(paths, ids) {
        assert.deepEqual(
          Array.from(paths),
          state.media.assets.map((a) => a.path),
        );
        assert.deepEqual(
          Array.from(ids),
          state.media.assets.map((a) => a.id),
        );
        state.media.assets = [];
      },
    },
  };
  const stores = Object.fromEntries(
    Object.keys(state).map((key) => [
      key,
      {
        getState: () => state[key],
        setState: (next) => Object.assign(state[key], typeof next === 'function' ? next(state[key]) : next),
        persist: { hasHydrated: () => true },
      },
    ]),
  );
  const A = {
    S: Object.fromEntries(Object.keys(stores).map((key) => [key, () => stores[key]])),
    setTheme: (preference) => {
      state.theme.preference = preference;
    },
    store: (p) =>
      ({
        'src/features/workflow/stores/studio-store.ts': stores.studio,
        'src/features/ai-assistant/stores/chat-inbox-store.ts': stores.inbox,
      })[p],
    M: (p) => modules[p],
  };
  const evaluate = async (expr) => {
    const value = await runInNewContext(expr, { __audit: A, A });
    return value === undefined ? null : JSON.parse(JSON.stringify(value));
  };
  const app = {
    sim: { udid: 'example' },
    eval: evaluate,
    waitFor: async (expr) => assert.equal(await evaluate(expr), true),
    job: (body) => evaluate('(async (A) => {' + body + '})(A)'),
  };
  return { state, app, stores, keyWrites, modules };
}

async function start(app) {
  await waitForFixtureStores(app, app.sim);
  const fixture = await prepareFixture(app, ports);
  await seedFixture(app, fixture);
  return fixture;
}

test('the runner requires the selected simulator and completed storage reads', async () => {
  const { app, stores, keyWrites } = simulator();
  await assert.rejects(waitForFixtureStores(app, { udid: 'another' }), /different simulator/);
  for (const name of Object.keys(stores)) {
    stores[name].persist.hasHydrated = () => false;
    await assert.rejects(start(app));
    stores[name].persist.hasHydrated = () => true;
  }
  // The separate node read phase exposes getState, but cannot prove the settings were loaded.
  delete stores.display.persist;
  await assert.rejects(start(app));
  assert.deepEqual(keyWrites, []);
});

test('existing records are protected even without a connection or with a matching example name', async () => {
  for (const [name, data] of [
    ['servers', { servers: [{ name: 'Studio 4090', host: '127.0.0.1', port: 8288 }] }],
    ['workflows', { assets: [{ id: 'history' }] }],
    ['workflows', { bindings: [{ id: 'existing' }] }],
    ['media', { assets: [{ id: 'local' }] }],
    ['display', { displays: { wf: {} } }],
    ['chat', { sessions: { 'agent:conv-1': {} } }],
    ['inbox', { inbox: { 'agent:conv-1': [] } }],
    ['ai', { provider: {} }],
    ['ai', { customPrompt: 'private' }],
    ['ai', { endpointKeys: { url: 'key' } }],
    ['jobs', { jobs: [{ id: 'existing' }] }],
    ['keys', { entries: { 'ai.anthropic': {} } }],
    ['keys', { unreadable: true }],
  ]) {
    const { app, state, keyWrites } = simulator();
    Object.assign(state[name], data);
    const before = JSON.stringify(state);
    await assert.rejects(start(app), /existing data|cannot verify/);
    assert.equal(JSON.stringify(state), before);
    assert.deepEqual(keyWrites, []);
  }
});

test('only local stubs, a run-specific fake key and the correct Cabin binding are used', async () => {
  const { app, state, keyWrites } = simulator();
  const fixture = await start(app);
  assert.deepEqual(
    state.servers.servers.map((s) => [s.host, s.port]),
    [
      ['127.0.0.1', 8288],
      ['localhost', 8290],
      ['127.0.0.1', 8290],
    ],
  );
  assert.ok(state.servers.servers.every((s) => !s.token));
  assert.equal(state.ai.provider.endpointUrl, 'http://127.0.0.1:8290/v1');
  assert.equal(state.conv.currentId, 'conv-1');
  assert.deepEqual(keyWrites, [['put', fixture.e2eKeyId]]);
  const cabin = state.workflows.workflow[1];
  state.workflows.workflow.unshift({ ...cabin, serverId: 'server-2', id: 'other' });
  const vars = { SERVER_ID: 'server-0', CABIN_ID: 'workflow-1', STUB_PORT: '8288' };
  assert.deepEqual(await seededIds(app, ports, fixture), vars);
  assert.deepEqual(await seededIds(app, ports), vars);
  state.workflows.workflow.push({ ...cabin, id: 'duplicate' });
  await assert.rejects(seededIds(app, ports), /one Cabin/);
  state.servers.servers[0].host = 'elsewhere.invalid';
  await assert.rejects(seededIds(app, ports), /local test servers/);
});

test('cleanup restores the original appearance, conversation and Studio choices without touching examples', async () => {
  const { app, state, keyWrites } = simulator();
  const before = JSON.stringify(state);
  const fixture = await start(app);
  assert.equal(state.media.assets.length, 8);
  state.studio = { selectedId: 'server-0', recent: {}, pinned: [] };
  await restoreFixture(app, fixture);
  assert.equal(JSON.stringify(state), before);
  assert.deepEqual(keyWrites, [
    ['put', fixture.e2eKeyId],
    ['delete', fixture.e2eKeyId],
  ]);
  await assert.rejects(restoreFixture(app, fixture), /ownership/);
});

test('cleanup refuses a different run or unrelated records before deleting anything', async () => {
  const { app, state, keyWrites } = simulator();
  const fixture = await start(app);
  const other = await prepareFixture(simulator().app, ports);
  await assert.rejects(restoreFixture(app, other), /ownership/);
  state.workflows.assets.push({ id: 'unrelated' });
  await assert.rejects(restoreFixture(app, fixture), /unrelated/);
  assert.equal(state.media.assets.length, 8);
  assert.deepEqual(keyWrites, [['put', fixture.e2eKeyId]]);
});

test('cleanup removes fixture pins, explicit empty selections and bypass-only settings', async () => {
  for (const display of [
    { pinnedIds: ['2', '5', '1'], bypassed: [] },
    { pinnedIds: [], bypassed: ['3'] },
    { bypassed: ['3'] },
  ]) {
    const { app, state } = simulator();
    const before = JSON.stringify(state);
    const fixture = await start(app);
    const { CABIN_ID } = await seededIds(app, ports, fixture);
    state.display.displays[CABIN_ID] = display;
    await restoreFixture(app, fixture);
    assert.equal(JSON.stringify(state), before);
  }
});

test('an unrelated display entry blocks cleanup even with an empty selection', async () => {
  const { app, state, keyWrites } = simulator();
  const fixture = await start(app);
  state.display.displays.unrelated = { pinnedIds: [], bypassed: [] };
  const current = JSON.stringify(state);
  await assert.rejects(restoreFixture(app, fixture), /unrelated/);
  assert.equal(JSON.stringify(state), current);
  assert.deepEqual(keyWrites, [['put', fixture.e2eKeyId]]);
});

test('unknown node settings are never treated as an empty fixture', async () => {
  for (const displays of [null, undefined, []]) {
    const { app, state, keyWrites } = simulator();
    state.display.displays = displays;
    await assert.rejects(start(app), /existing data/);
    assert.deepEqual(keyWrites, []);

    state.display.displays = {};
    const fixture = await start(app);
    state.display.displays = displays;
    const before = JSON.stringify(state);
    await assert.rejects(restoreFixture(app, fixture), /cannot verify node settings/);
    assert.equal(JSON.stringify(state), before);
    assert.deepEqual(keyWrites, [['put', fixture.e2eKeyId]]);
  }
});

test('a failed media deletion is surfaced with the index and run marker intact', async () => {
  const { app, state, modules } = simulator();
  const fixture = await start(app);
  modules['src/services/image-storage.ts'].deleteGeneratedMedia = () => {};
  await assert.rejects(restoreFixture(app, fixture), /could not be removed/);
  assert.equal(state.media.assets.length, 8);
  assert.ok(state.keys.entries[fixture.e2eKeyId]);
});

test('a replaced local connection with the same name and address cannot authorize cleanup', async () => {
  const { app, state, keyWrites } = simulator();
  const fixture = await start(app);
  state.servers.servers[1].id = 'a-different-office';
  await assert.rejects(restoreFixture(app, fixture), /unrelated/);
  assert.equal(state.media.assets.length, 8);
  assert.deepEqual(keyWrites, [['put', fixture.e2eKeyId]]);
});

test('the exact connection from an interrupted Add is removed with the other fixtures', async () => {
  const { app, state } = simulator();
  const fixture = await start(app);
  state.servers.addServer({ name: 'E2E stub', host: 'localhost', port: 8288 });
  await restoreFixture(app, fixture);
  assert.equal(state.servers.servers.length, 0);
});

test('a missing slot or repeated setup cannot fall through to the shared reset', async () => {
  const { app, state, keyWrites } = simulator();
  await assert.rejects(seedFixture(app, { before: {}, ports }), /fresh e2e fixture/);
  const fixture = await start(app);
  await assert.rejects(seedFixture(app, fixture), /fresh e2e fixture/);
  assert.equal(state.media.assets.length, 8);
  assert.deepEqual(keyWrites, [['put', fixture.e2eKeyId]]);
});
