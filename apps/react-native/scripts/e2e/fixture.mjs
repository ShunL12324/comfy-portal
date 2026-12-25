// Only the e2e runner uses these guards. The shared screen audit has different reset semantics.
import { randomBytes } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { seed, waitForStores } from '../screen-audit/seed.mjs';

const STUDIO = 'src/features/workflow/stores/studio-store.ts';
const INBOX = 'src/features/ai-assistant/stores/chat-inbox-store.ts';
const inApp = (fn, ...args) => `(${fn})(globalThis.__audit, ...${JSON.stringify(args)})`;

export async function waitForFixtureStores(app, sim) {
  if (!sim.udid || app.sim?.udid !== sim.udid) throw new Error('refusing to use a different simulator');
  await waitForStores(app);
  await app.waitFor(
    inApp(
      (A, ...paths) =>
        [A.S.theme(), A.S.jobs(), A.S.display(), ...paths.map(A.store)].every((s) => s?.persist?.hasHydrated()),
      STUDIO,
      INBOX,
    ),
    20000,
  );
}

// Runs inside the simulator. Never export user content, credentials or connection names in diagnostics.
function originalPreferences(A, studioPath, inboxPath) {
  const state = (key) => A.S[key]().getState();
  const keys = state('keys');
  const ai = state('ai');
  const wf = state('workflows');
  // A missing or unreadable dictionary is not proof of an empty simulator.
  const populated = (items) =>
    !items || typeof items !== 'object' || Array.isArray(items) || Object.keys(items).length > 0;
  if (!keys.ready || keys.unreadable) throw new Error('cannot verify key storage');
  if (
    state('servers').servers.length ||
    wf.workflow.length ||
    wf.assets.length ||
    wf.bindings.length ||
    populated(wf.hiddenServerWorkflows) ||
    populated(wf.lastServerSync) ||
    state('media').assets.length ||
    state('jobs').jobs.length ||
    populated(state('display').displays) ||
    populated(state('chat').sessions) ||
    populated(A.store(inboxPath).getState().inbox) ||
    populated(keys.entries) ||
    ai.provider ||
    ai.customPrompt ||
    populated(ai.endpointKeys)
  ) {
    throw new Error('simulator contains existing data; use an isolated fixture');
  }
  const { selectedId, recent, pinned } = A.store(studioPath).getState();
  return {
    preference: state('theme').preference,
    currentId: state('conv').currentId,
    selectedId,
    recent,
    pinned,
  };
}

export async function prepareFixture(app, ports) {
  const before = await app.eval(inApp(originalPreferences, STUDIO, INBOX));
  return { before, ports, e2eKeyId: 'ai.openai-compatible.e2e-' + randomBytes(16).toString('hex') };
}

export async function seedFixture(app, fixture) {
  // Without an explicit slot the shared screen-audit helper performs its own reset.
  if (!fixture?.before || !fixture.e2eKeyId || fixture.serverIds) throw new Error('expected a fresh e2e fixture');
  const [comfyPort, cloudPort] = fixture.ports;
  const { servers, workflows, media, serverIds } = await seed(app, {
    comfyPort,
    cloudPort,
    e2eKeyId: fixture.e2eKeyId,
  });
  fixture.serverIds = serverIds;
  return { servers, workflows, media };
}

// A Cabin on another connection must never be selected. --no-seed may only reuse a local test fixture.
function flowVariables(A, ports, expectedKey) {
  const keys = A.S.keys().getState();
  const ids = Object.keys(keys.entries);
  const [key] = ids;
  const slot = /^ai\.openai-compatible\.e2e-[0-9a-f]{32}$/;
  if (keys.unreadable || !keys.ready || ids.length !== 1 || !slot.test(key) || (expectedKey && key !== expectedKey))
    throw new Error('expected a local e2e fixture');
  const ai = A.S.ai().getState();
  if (
    ai.provider?.endpointUrl !== 'http://127.0.0.1:' + ports[1] + '/v1' ||
    !Object.values(ai.endpointKeys).includes(key)
  )
    throw new Error('expected the local example provider');
  const servers = A.S.servers().getState().servers;
  if (servers.some((s) => !['127.0.0.1', 'localhost'].includes(s.host) || !ports.includes(s.port) || s.token))
    throw new Error('the fixture must use only local test servers');
  const studio = servers.filter((s) => s.name === 'Studio 4090' && s.host === '127.0.0.1' && s.port === ports[0]);
  if (studio.length !== 1 || !studio[0].id) throw new Error('expected one local Studio connection');
  const cabin = A.S.workflows()
    .getState()
    .workflow.filter((w) => w.serverId === studio[0].id && w.name === 'Cabin SD1.5 batch');
  if (cabin.length !== 1 || !cabin[0].id) throw new Error('expected one Cabin workflow on Studio');
  return { SERVER_ID: studio[0].id, CABIN_ID: cabin[0].id, STUB_PORT: String(ports[0]) };
}

export function seededIds(app, ports, fixture) {
  return app.eval(inApp(flowVariables, ports, fixture?.e2eKeyId));
}

// Only a run that started on empty stores may clean up. Preserve saved environments, including edited examples.
async function restore(A, studioPath, { before, ports, e2eKeyId, serverIds }) {
  const S = A.S;
  const keys = S.keys().getState();
  if (keys.unreadable || !keys.ready || !keys.entries[e2eKeyId] || Object.keys(keys.entries).length !== 1)
    throw new Error('fixture ownership changed; refusing to clear data');
  const servers = S.servers().getState().servers;
  // The only connection the UI can add after seeding is the one from 02, if that flow stopped early.
  const added = (s) => s.name === 'E2E stub' && s.host === 'localhost' && s.port === ports[0];
  const local = new Set(servers.map((s) => s.id));
  const media = S.media().getState().assets;
  const wf = S.workflows().getState();
  const bindings = new Set(wf.bindings.map((b) => b.assetId));
  const workflowIds = new Set(wf.bindings.map((b) => b.id));
  const { displays } = S.display().getState();
  if (!displays || typeof displays !== 'object' || Array.isArray(displays))
    throw new Error('cannot verify node settings');
  if (
    servers.some((s) => !['127.0.0.1', 'localhost'].includes(s.host) || !ports.includes(s.port) || s.token) ||
    (serverIds && servers.some((s) => !serverIds.includes(s.id) && !added(s))) ||
    servers.filter(added).length > 1 ||
    wf.assets.some((asset) => !bindings.has(asset.id)) ||
    Object.keys(displays).some((id) => !workflowIds.has(id)) ||
    [...wf.bindings, ...media, ...S.jobs().getState().jobs].some((item) => !local.has(item.serverId)) ||
    Object.keys(S.chat().getState().sessions).some(
      (id) => !/^agent:conv-[1-4]$/.test(id) && !local.has(id.split(':')[0]),
    )
  )
    throw new Error('unrelated records found; refusing to clear data');
  if (media.length) {
    await A.M('src/services/image-storage.ts').deleteGeneratedMedia(
      media.map((m) => m.path),
      media.map((m) => m.id),
    );
    if (S.media().getState().assets.length) throw new Error('example media could not be removed');
  }
  await S.jobs().setState({ jobs: [] });
  await S.servers().setState({ servers: [] });
  await S.workflows().setState({
    workflow: [],
    assets: [],
    bindings: [],
    hiddenServerWorkflows: {},
    lastServerSync: {},
  });
  await S.display().setState({ displays: {} });
  await S.ai().setState({ provider: null, endpointKeys: {} });
  await S.chat().setState({ sessions: {} });
  await S.conv().setState({ currentId: before.currentId });
  await S.theme().setState({ preference: before.preference });
  await A.store(studioPath).setState({ selectedId: before.selectedId, recent: before.recent, pinned: before.pinned });
  await A.M('src/features/keys/services/keys.ts').removeKey(e2eKeyId);
}

export async function restoreFixture(app, fixture) {
  await app.job('return ' + inApp(restore, STUDIO, fixture) + ';');
  const after = await app.eval(inApp(originalPreferences, STUDIO, INBOX));
  if (!isDeepStrictEqual(after, fixture.before)) throw new Error('preferences were not restored');
  return 'removed the local fixture and restored preferences';
}
