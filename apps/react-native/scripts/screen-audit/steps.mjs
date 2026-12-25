// The shot list. Each step is replayed from a clean state once per theme: `run(t)` opens the screen or sheet,
// the runner waits `settle` ms and screenshots, then `after(t)` undoes what the step changed.
// A step that throws or exceeds `timeout` is logged as skipped and the run continues.
//
// Fields: id (file name stem, also the notes key), area, route (for the caption), how (how it was opened),
// themes (default both), run, after, settle (ms before the shot, default 1200), timeout (ms, default 45000),
// manualTheme (the step switches theme itself), expect (text that must be in the React tree before the shot).
//
// The `t` helpers are documented in run.mjs (class Ctx).

const run = (t) => `/workflow/${t.ids.sid0}/run/${t.ids.wid0}`;
const server = (t, i = 0) => `/workflow/${t.ids['sid' + i]}`;
async function openRun(t, assistant = false) {
  await t.open(run(t), assistant ? { ask: '1' } : undefined);
  if (assistant) await t.waitInput('agent-message-input');
  else await t.ready('generate-button');
}

async function nodes(t) {
  await openRun(t);
  await browse(t);
}

async function browse(t) {
  await t.tap('run-browse-nodes');
  await t.waitInput('Search by name or ID');
}

async function node(t, id, action = 'open') {
  await openRun(t);
  await findNode(t, id);
  if (action === 'show') return;
  if (action === 'menu') return t.tap('run-options-' + id);
  await t.tap('run-node-' + id);
  await t.ready('run-apply');
}

async function findNode(t, id) {
  await browse(t);
  await t.type('Search by name or ID', '#' + id);
  await t.blur();
  await t.ready('run-node-' + id);
}

async function subgraph(t) {
  await nodes(t);
  await reveal(t, 'run-group-12');
  await t.tap('run-group-12');
}

// One output and one nested node. A borrowed local fixture may already have either pinned.
async function checkPin(t, id, roundTrip) {
  const skips = ['12', '17'];
  await bypass(t, skips); // Stashes the original settings for cleanup, even if a step fails.
  await openRun(t);
  const before = await t.until(() => t.call('homePins'));
  const changed = before.includes(id) ? before.filter((key) => key !== id) : [...before, id].sort();
  const record = `globalThis.__audit.S.display().getState().displays[${JSON.stringify(t.ids.wid0)}]`;
  const readBypass = () => t.eval(`(${record}?.bypassed ?? []).slice().sort()`);
  const bypassed = await readBypass();
  if (!skips.every((key) => bypassed.includes(key))) throw new Error('Bypass setup incomplete');
  const pinned = (expected) => t.until(async () => (await t.call('nodePinned', id)) === expected);

  for (const expected of roundTrip ? [changed, before] : [changed]) {
    await findNode(t, id);
    const next = expected.includes(id);
    await pinned(!next);
    await t.tap('run-node-pin-' + id);
    await pinned(next);
    await t.tap('app-bar-back');
    await t.until(async () => !(await t.has('run-node-pin-' + id)));
    await t.ready('run-browse-nodes');
    const actual = await t.until(() => t.call('homePins'));
    if (JSON.stringify(actual) !== JSON.stringify(expected))
      throw new Error('Create pins disagree with Nodes after toggling #' + id);
    if (JSON.stringify(await readBypass()) !== JSON.stringify(bypassed))
      throw new Error('Pin action on #' + id + ' changed Bypass');
  }
  if (roundTrip) {
    await findNode(t, id);
    await pinned(before.includes(id));
    await t.tap('run-node-' + id);
    await t.until(async () => (await t.call('nodePinned')) === before.includes(id));
    await t.tap('run-apply');
    await pinned(before.includes(id));
  }
}

/** The Run list is virtualised: scrolls it down until a control matching `m` is mounted (a card off screen isn't). */
async function reveal(t, m, opts = {}) {
  for (let y = 0; y <= 3600; y += 300) {
    if (await t.has(m, opts)) return;
    await t.call('scroll', 'run-node-list', y);
    await t.sleep(350);
  }
  throw new Error('not in the Run list: ' + m);
}

/** Generates on the run page; resolves with the prompt id the app sent to the stub. */
async function generate(t) {
  const before = t.stub.lastPromptId();
  // By testID: Generate holds hidden width-reserve labels ("Submitting", "Saving"), so its text isn't just "Generate".
  await t.press('generate-button');
  return t.until(() => {
    const id = t.stub.lastPromptId();
    return id && id !== before ? id : null;
  }, 10000).then((id) => ((t.gens ||= []).push(id), id));
}

/** `after` for generation steps: lets every job this step started finish, so no polling or "Generation Lost" leaks into later shots. */
async function finishGens(t) {
  for (const id of t.gens || []) {
    t.stub.markDone(id);
    t.stub.send({ type: 'execution_success', data: { prompt_id: id } });
    t.stub.send({ type: 'executing', data: { node: null, prompt_id: id } });
  }
  t.gens = [];
  await t.closeSheets();
  await t.sleep(1500);
}

const sendProgress = (t, id) => {
  t.stub.send({ type: 'execution_start', data: { prompt_id: id } });
  t.stub.send({ type: 'executing', data: { node: '3', prompt_id: id } });
  t.stub.send({ type: 'progress', data: { value: 11, max: 28, node: '3', prompt_id: id } });
};

async function bypass(t, keys) {
  await t.save('display', 'displays');
  await t.eval(`(() => { const D = globalThis.__audit.S.display().getState(); for (const k of ${JSON.stringify(keys)}) D.setBypassed(${JSON.stringify(t.ids.wid0)}, k, true); return 1; })()`);
}

async function sourceNotice(t, action) {
  await openServer(t);
  const sid = JSON.stringify(t.ids.sid0);
  const ids = await t.until(() => t.eval(`(() => {
    const files = globalThis.__audit.S.workflows().getState().workflow.filter(
      (w) => w.serverId === ${sid} && w.addMethod === 'server-sync');
    const ids = ['lighthouse-sdxl', 'cabin-sd15'].map((name) => files.find((w) => w.name === name)?.id);
    return ids.every(Boolean) ? ids : null;
  })()`), 15000);
  await t.save('workflows', 'workflow');
  await t.eval(`(() => {
    const [update, missing] = ${JSON.stringify(ids)};
    globalThis.__audit.S.workflows().setState((st) => ({
      workflow: st.workflow.map((w) => w.id === update
        ? { ...w, serverSync: { ...w.serverSync, incoming: { name: w.name, data: w.data, modified: Date.now(), size: 4096 } } }
        : w.id === missing ? { ...w, serverSync: { ...w.serverSync, sourceMissing: true } } : w)
    }));
    return true;
  })()`);
  if (!action) return;
  const missing = action === 'missing';
  await t.tap('workflow-actions-' + ids[missing ? 1 : 0]);
  await t.tap(missing ? 'Keep local copy' : 'Update available');
  await t.waitText(missing ? 'Source removed' : 'Workflow update');
}

// Only the runner's own second stub is paused. Never try a LAN address to simulate an outage.
async function offline(t, cached) {
  const port = t.runner.officePort;
  await t.runner.stubs[port].close();
  delete t.runner.stubs[port];
  if (cached) {
    for (const field of ['workflow', 'assets', 'bindings', 'lastServerSync']) await t.save('workflows', field);
    await t.eval(`(() => {
      const W = globalThis.__audit.S.workflows();
      const sid = ${JSON.stringify(t.ids.sid1)};
      const templates = W.getState().workflow.filter((w) => w.serverId === ${JSON.stringify(t.ids.sid0)} &&
        ['Lighthouse SDXL + Upscale', 'Cabin SD1.5 batch'].includes(w.name));
      for (const w of templates) W.getState().addWorkflow({ name: w.name, data: w.data, serverId: sid, addMethod: 'file' });
      W.setState({ lastServerSync: { ...W.getState().lastServerSync, [sid]: new Date(Date.now() - 7200e3).toISOString() } });
      return true;
    })()`);
  }
  await t.open(server(t, 1));
  await t.waitText(cached ? /^Offline · last synced / : /offline/i, 20000);
}

async function connections(t) {
  await t.open('/');
  await t.tap('server-title-menu');
  await t.ready('server-row-' + t.ids.sid0);
}

async function manage(t, id = t.ids.sid0) {
  await connections(t);
  await t.tap('server-actions-' + id);
  await t.ready('Edit connection');
}

async function editConnection(t, id) {
  await manage(t, id);
  await t.tap('Edit connection');
  await t.waitInput('connection-host');
}

async function workflowSearch(t) {
  await openServer(t);
  await t.tap('workflow-search');
  await t.waitInput('Search workflows');
}

async function conversations(t) {
  await openAgent(t);
  await t.tap('agent-history');
  await t.waitInput('Search conversations');
  await t.ready('conversation-conv-1');
}

// Scope the old rental record to these two shots. Persisting it in the shared seed would
// reopen the upgrade reminder on every reload, including unrelated e2e and benchmark flows.
async function openPreviousConnection(t, edit = false) {
  await t.save('servers', 'servers');
  await t.eval(`(globalThis.__audit.S.servers().getState().updateServer(${JSON.stringify(t.ids.sid2)},
    { cloud: { provider: 'vast', instanceId: 2741188, pricePerHour: 0.62, startedAt: Math.floor(Date.now() / 1000) - 5400 } }), 1)`);
  if (edit) await editConnection(t, t.ids.sid2);
  else await t.open(server(t, 2));
}

export const AREAS = ['Studio', 'Agent', 'Servers', 'Workflows & Run', 'Gallery', 'Environments', 'Settings'];

export const steps = [
  { id: '00-studio', area: 'Studio', route: '/', how: 'Current connection and workflows', run: async (t) => (await t.open('/'), t.ready('server-title-menu')) },

  // Assistant and its conversation history --------------------------------------------------------
  {
    id: '01-agent-home-noprovider', area: 'Agent', route: '/agent', how: 'New conversation without a configured provider',
    run: async (t) => {
      await t.save('ai', 'provider', null);
      await t.save('conv', 'currentId');
      await t.open('/agent');
      await t.tap('agent-history');
      await t.tap('conversation-new');
    },
  },
  { id: '02-agent-conversation', area: 'Agent', route: '/agent', how: 'Seeded conversation with one passing and one failing tool call', run: openAgent },
  { id: '03-agent-title-menu', area: 'Agent', route: '/agent', how: 'Open the conversation menu', run: async (t) => (await openAgent(t), t.tap('agent-title-menu')), expect: /Compact context/ },
  {
    id: '04-agent-delete-confirm', area: 'Agent', route: '/agent', how: 'Conversation menu > Delete conversation, then cancel',
    run: async (t) => (await openAgent(t), await t.tap('agent-title-menu'), t.tap('Delete conversation')),
    expect: /Delete this conversation\?/,
    after: async (t) => (await t.tap('sheet-cancel'), t.waitText(/Yes, go ahead/)),
  },
  { id: '05-agent-tool-detail', area: 'Agent', route: '/agent', how: 'Tap a tool row to expand it', run: async (t) => (await openAgent(t), t.tap('List saved environments')), after: (t) => t.press('List saved environments') },
  { id: '06-agent-composer-keyboard', area: 'Agent', route: '/agent', how: 'Focus the composer', run: async (t) => (await openAgent(t), t.focus('agent-message-input')), settle: 1600, after: (t) => t.blur() },
  {
    id: '07-agent-composer-typing-keyboard', area: 'Agent', route: '/agent', how: 'Type a long message',
    run: async (t) => {
      await openAgent(t);
      await t.focus('agent-message-input');
      await t.type('agent-message-input', 'Make a copy of the Qwen environment and add the latest portrait workflow. Please keep the default sampler settings and the original environment.');
    },
    settle: 1600,
    after: async (t) => (await t.type('agent-message-input', ''), t.blur()),
  },
  { id: '08-agent-history', area: 'Agent', route: '/agent', how: 'Assistant > Conversations', run: conversations },
  { id: '09-agent-history-search', area: 'Agent', route: '/agent', how: 'Conversations > focus Search conversations', run: async (t) => (await conversations(t), t.focus('Search conversations')), after: (t) => t.blur() },
  {
    id: '10-agent-history-noresults', area: 'Agent', route: '/agent', how: 'Search conversations for "zebra unicorn"',
    run: async (t) => (await conversations(t), t.type('Search conversations', 'zebra unicorn')),
    after: async (t) => (await t.type('Search conversations', ''), t.blur()),
  },

  // Studio and Connections -----------------------------------------------------------------------
  { id: '11-servers-list', area: 'Servers', route: '/servers', how: 'Connections via its direct link', run: (t) => t.open('/servers') },
  { id: '11b-connections', area: 'Servers', route: '/', how: 'Studio > Connections', run: connections },
  {
    id: '12-servers-search-noresults', area: 'Servers', route: '/', how: 'Find connection with five local rows, search "h100"',
    run: async (t) => {
      // The field appears above four connections. Give the two temporary rows fresh IDs.
      await t.save('servers', 'servers');
      await t.eval(`(() => {
        for (const n of [1, 2]) globalThis.__audit.S.servers().getState().addServer({ name: 'Audit ' + n,
          host: 'localhost', port: ${t.stub.port}, useSSL: 'Auto' });
        return true;
      })()`);
      await connections(t);
      await t.waitInput('Find connection');
      await t.type('Find connection', 'h100');
      await t.blur();
    },
    after: (t) => t.type('Find connection', ''),
  },
  { id: '13-connection-actions', area: 'Sheets: Server', route: '/', how: 'Connections > Manage Studio 4090', run: (t) => manage(t) },
  {
    id: '14-sheet-connection-edit-keyboard', area: 'Sheets: Server', route: '/', how: 'Edit connection > focus the address with port',
    run: async (t) => (await editConnection(t), t.focus('connection-host', { last: true })),
    settle: 1600, after: (t) => t.blur(),
  },
  {
    id: '14b-sheet-connection-token', area: 'Sheets: Server', route: '/', how: 'Edit connection > Add token, leave empty',
    run: async (t) => (await editConnection(t), t.tap(/^Add .*token/i)), settle: 1600,
  },
  { id: '15-sheet-connection-add', area: 'Sheets: Server', route: '/', how: 'Connections > Add connection', run: async (t) => (await connections(t), await t.tap('servers-add'), t.waitInput('add-server-host')) },
  { id: '16-server-workflows', area: 'Servers', route: '/', how: 'Select Studio 4090 in Connections', run: async (t) => (await connections(t), await t.tap('server-row-' + t.ids.sid0), t.ready('workflow-card-' + t.ids.wid0)) },
  { id: '17-server-workflows-filter-server', area: 'Servers', route: '/workflow/[serverId]', how: 'Search workflows > Server', run: async (t) => (await workflowSearch(t), t.tap('Server')) },
  {
    id: '18-server-workflows-search-noresults', area: 'Servers', route: '/workflow/[serverId]', how: 'Search workflows for "zzz"',
    run: async (t) => (await workflowSearch(t), t.type('Search workflows', 'zzz', { last: true })),
    after: (t) => t.type('Search workflows', '', { last: true }),
  },
  { id: '19-server-connection-settings', area: 'Sheets: Server', route: '/', how: 'Manage Studio > Edit connection', run: (t) => editConnection(t) },
  {
    id: '20-confirm-remove-connection', area: 'Sheets: Confirm', route: '/', how: 'Manage Studio > Remove connection, then cancel',
    run: async (t) => (await manage(t), t.tap('Remove connection')), expect: /Remove connection\?/,
    after: (t) => t.tap('sheet-cancel'),
  },
  { id: '21-sheet-add-workflow', area: 'Sheets: Import', route: '/workflow/[serverId]', how: 'Workflows > Add workflow', run: async (t) => (await openServer(t), t.tap('studio-add-workflow')) },
  { id: '22-sheet-add-workflow-history-step', area: 'Sheets: Import', route: '/workflow/[serverId]', how: 'Add workflow > From history', run: async (t) => (await addWorkflow(t), t.press(/^From history/)) },
  {
    id: '23-sheet-add-workflow-history-pick', area: 'Sheets: Import', route: '/workflow/[serverId]', how: 'From history > pick a workflow',
    run: async (t) => (await addWorkflow(t), await t.press(/^From history/), await t.sleep(900), t.press(/^Lighthouse SDXL \+ Upscale/, { last: true })),
  },
  {
    id: '24-sheet-import-clipboard-step', area: 'Sheets: Import', route: '/workflow/[serverId]', how: 'Add workflow > From clipboard (clipboard empty)',
    run: async (t) => (await t.clipboard(''), await addWorkflow(t), t.tap(/^From clipboard/)), expect: /Clipboard is empty/,
    settle: 1500,
  },
  {
    id: '24b-clipboard-retry', area: 'Sheets: Import', route: '/workflow/[serverId]', how: 'Retry an empty clipboard read, keep the inline notice',
    run: async (t) => (await t.clipboard(''), await addWorkflow(t), await t.tap(/^From clipboard/), await t.waitText('Clipboard is empty'), t.tap('Retry')),
    settle: 350,
  },
  {
    id: '25-sheet-import-configure', area: 'Sheets: Import', route: '/workflow/[serverId]', how: 'From clipboard with fake workflow JSON (clipboard read patched)',
    run: async (t) => (await t.clipboard('workflow2'), await addWorkflow(t), t.tap(/^From clipboard/)),
    settle: 1800,
  },
  { id: '26-workflow-longpress-menu', area: 'Sheets: Workflow', route: '/workflow/[serverId]', how: 'Long-press an imported workflow', run: async (t) => (await openServer(t), t.tap('workflow-card-' + t.ids.wid0, { long: true, last: true })) },
  {
    id: '27-confirm-remove-workflow', area: 'Sheets: Confirm', route: '/workflow/[serverId]', how: 'Long-press > Remove workflow (never confirmed)',
    run: async (t) => (await openServer(t), await t.tap('workflow-card-' + t.ids.wid0, { long: true, last: true }), await t.sleep(900), t.press(/^Remove workflow$/, { last: true })),
    after: (t) => t.tap('sheet-cancel'),
  },
  {
    id: '28-server-workflow-longpress', area: 'Sheets: Workflow', route: '/workflow/[serverId]', how: 'Long-press a server-synced workflow',
    run: async (t) => (await openServer(t), await t.waitText(/^lighthouse-sdxl$/, 15000), t.press(/^Open lighthouse-sdxl/, { long: true })),
  },

  // Workflows & Run -----------------------------------------------------------------------------
  { id: '29-run-page', area: 'Workflows & Run', route: '/workflow/[serverId]/run/[workflowId]', how: 'Open Lighthouse SDXL + Upscale', run: (t) => openRun(t), settle: 2000 },
  { id: '30-run-workflow-menu', area: 'Workflows & Run', route: '/workflow/[serverId]/run/[workflowId]', how: 'Create > Workflow actions', run: async (t) => (await openRun(t), await t.tap('run-title-menu'), t.ready('run-menu-ask')), expect: /^Nodes$/ },
  { id: '31-run-nodes', area: 'Workflows & Run', route: '/workflow/[serverId]/run/[workflowId]', how: 'Create > Nodes', run: nodes },
  { id: '32-run-nodes-scrolled', area: 'Workflows & Run', route: '/workflow/[serverId]/run/[workflowId]', how: 'Scroll the node list', run: async (t) => (await nodes(t), t.call('scroll', 'run-node-list', 360)) },
  { id: '33-run-nodes-image-subgraph-card', area: 'Workflows & Run', route: '/workflow/[serverId]/run/[workflowId]', how: 'Find the subgraph group in Nodes', run: async (t) => (await nodes(t), await reveal(t, 'run-group-12'), t.call('scroll', 'run-node-list', 320)) },
  { id: '34-run-subgraph-layer', area: 'Workflows & Run', route: '/workflow/[serverId]/run/[workflowId]', how: 'Expand group #12', run: subgraph, settle: 1500 },
  { id: '35-run-subgraph-actions-menu', area: 'Sheets: Run', route: '/workflow/[serverId]/run/[workflowId]', how: 'Group #12 > Options', run: async (t) => (await subgraph(t), t.tap('run-group-options-12')) },
  {
    id: '36-run-subgraph-bypassed-card', area: 'Workflows & Run', route: '/workflow/[serverId]/run/[workflowId]', how: 'Group #12 bypassed',
    run: async (t) => (await bypass(t, ['12']), subgraph(t)),
  },
  { id: '37-run-node-actions-menu', area: 'Sheets: Run', route: '/workflow/[serverId]/run/[workflowId]', how: 'FreeU V2 > Options', run: (t) => node(t, '17', 'menu') },
  {
    id: '38-run-node-bypassed-card', area: 'Workflows & Run', route: '/workflow/[serverId]/run/[workflowId]', how: 'FreeU V2 bypassed',
    run: async (t) => (await bypass(t, ['17']), node(t, '17', 'show')),
  },
  {
    id: '39-confirm-bypass-node-drops-links', area: 'Sheets: Confirm', route: '/workflow/[serverId]/run/[workflowId]', how: 'Load Checkpoint > Options > Bypass, then cancel',
    run: async (t) => (await node(t, '4', 'menu'), t.tap(/^Bypass/)),
    settle: 1500, after: (t) => t.tap('sheet-cancel'),
  },
  {
    id: '40-run-output-pin', area: 'Workflows & Run', route: '/workflow/[serverId]/run/[workflowId]',
    how: 'Nodes > find #9 > toggle the Save Image pin twice, verify Create each time, then edit and return to the same row',
    run: (t) => checkPin(t, '9', true),
  },
  {
    id: '41-run-nested-pin', area: 'Workflows & Run', route: '/workflow/[serverId]/run/[workflowId]',
    how: 'Nodes > find #12:5:1 > toggle the pin > verify Create with #12 and #17 still bypassed',
    run: (t) => checkPin(t, '12:5:1', false),
  },
  { id: '42-sheet-queue-empty', area: 'Sheets: Run', route: '/workflow/[serverId]/run/[workflowId]', how: 'Queue pill before any generate on this screen', run: async (t) => (await openRun(t), t.tap('run-queue')), settle: 1800 },
  { id: '43-run-generating-waiting', area: 'Workflows & Run', route: '/workflow/[serverId]/run/[workflowId]', how: 'Generate (the stub accepts and never executes)', run: async (t) => (await openRun(t), generate(t)), settle: 1800, after: finishGens },
  { id: '44-run-generating-progress', area: 'Workflows & Run', route: '/workflow/[serverId]/run/[workflowId]', how: 'Generate, then stub sends progress 11/28 on KSampler', run: async (t) => (await openRun(t), sendProgress(t, await generate(t))), settle: 1500, after: finishGens },
  { id: '45-sheet-queue-items', area: 'Sheets: Run', route: '/workflow/[serverId]/run/[workflowId]', how: 'Queue pill while a job runs', run: async (t) => (await openRun(t), sendProgress(t, await generate(t)), await t.sleep(1000), t.tap('run-queue')), settle: 2000, after: finishGens },
  {
    id: '45b-sheet-queue-stale-theme', area: 'Sheets: Run', route: '/workflow/[serverId]/run/[workflowId]', how: 'Queue open in Dark, then switch to Light',
    themes: ['light'], manualTheme: true,
    run: async (t) => (await t.setTheme('dark'), await openRun(t), sendProgress(t, await generate(t)), await t.sleep(1000), await t.tap('run-queue'), await t.sleep(1800), t.setTheme('light')),
    settle: 4000, after: finishGens,
  },
  {
    id: '46-toast-generation-lost', area: 'Sheets: Toasts', route: '/workflow/[serverId]/run/[workflowId]', how: 'A pending job older than the 60 s grace that the server does not know, then reconcile',
    run: async (t) => {
      await openRun(t);
      // AppToast keeps the last toast mounted off-screen, so its text stays in the tree: wait out any earlier toast
      // (3 s visible plus the exit), then treat the job leaving the pending store as the moment the toast fires.
      await t.sleep(4000);
      await t.eval(`(() => { const A = globalThis.__audit;
        A.S.jobs().getState().addJob({ promptId: 'audit-lost-job', serverId: ${JSON.stringify(t.ids.sid0)}, workflowId: ${JSON.stringify(t.ids.wid0)}, queuedAt: Date.now() - 120000 });
        A.M('src/features/generation/services/job-recovery.ts').reconcileAll(); return 1; })()`);
      await t.until(() => t.eval(`!globalThis.__audit.S.jobs().getState().jobs.some((j) => j.promptId === 'audit-lost-job')`), 20000);
    },
    settle: 700, timeout: 60000, after: finishGens,
  },
  {
    id: '47-run-result', area: 'Workflows & Run', route: '/workflow/[serverId]/run/[workflowId]', how: 'Generate; stub reports two images',
    run: async (t) => {
      await openRun(t);
      const id = await generate(t);
      t.stub.markDone(id);
      t.stub.send({ type: 'execution_start', data: { prompt_id: id } });
      t.stub.send({ type: 'executed', data: { node: '9', prompt_id: id, output: { images: [{ filename: 'lighthouse_00042_.png', subfolder: 'portal', type: 'output' }, { filename: 'lighthouse_00043_.png', subfolder: 'portal', type: 'output' }] } } });
      t.stub.send({ type: 'execution_success', data: { prompt_id: id } });
      t.stub.send({ type: 'executing', data: { node: null, prompt_id: id } });
      t.gens = [];
      await t.ready('run-dot-1');
    },
    settle: 4000, after: finishGens,
  },
  {
    id: '48-run-assistant-empty', area: 'Workflows & Run', route: '/workflow/[serverId]/run/[workflowId] (Assistant)', how: 'Workflow assistant with no chat',
    run: async (t) => (await t.save('chat', 'sessions'), await t.eval(`globalThis.__audit.S.chat().getState().setMessages(${JSON.stringify(t.ids.sid0)}, ${JSON.stringify(t.ids.wid0)}, [])`), openRun(t, true)),
    settle: 1800,
  },
  { id: '49-run-assistant-conversation', area: 'Workflows & Run', route: '/workflow/[serverId]/run/[workflowId] (Assistant)', how: 'Seeded chat with two parameter changes', run: (t) => openRun(t, true), expect: /Make it moodier/ },
  {
    id: '50-run-assistant-clear-confirm', area: 'Sheets: Confirm', route: '/workflow/[serverId]/run/[workflowId] (Assistant)', how: 'Clear conversation, then cancel',
    run: async (t) => (await openRun(t, true), await t.waitText(/Make it moodier/), t.tap('Clear conversation')),
    expect: /Clear conversation\?/, after: async (t) => (await t.tap('sheet-cancel'), t.waitText(/Make it moodier/)),
  },
  { id: '51-run-assistant-composer-keyboard', area: 'Workflows & Run', route: '/workflow/[serverId]/run/[workflowId] (Assistant)', how: 'Focus the assistant composer', run: async (t) => (await openRun(t, true), t.focus('agent-message-input')), settle: 1600, after: (t) => t.blur() },
  { id: '52-sheet-selector-sampler', area: 'Sheets: Selectors', route: '/workflow/[serverId]/run/[workflowId]', how: 'KSampler > sampler', run: async (t) => (await node(t, '3'), t.tap(/^Sampler: /)), settle: 1600 },
  { id: '53-sheet-selector-model', area: 'Sheets: Selectors', route: '/workflow/[serverId]/run/[workflowId]', how: 'Load Checkpoint > model', run: async (t) => (await node(t, '4'), t.tap('model-selector')), settle: 2000 },
  {
    id: '54-sheet-selector-model-noresults', area: 'Sheets: Selectors', route: '/workflow/[serverId]/run/[workflowId]', how: 'Model selector, search "pony"',
    run: async (t) => (await node(t, '4'), await t.tap('model-selector'), await t.waitInput(/Search models/), await t.type(/Search models/, 'pony'), t.blur()),
    settle: 1400,
  },
  { id: '55-run-prompt-focused', area: 'Workflows & Run', route: '/workflow/[serverId]/run/[workflowId]', how: 'Focus the positive prompt', run: async (t) => (await node(t, '6'), t.focus(/^Enter text…$/)), settle: 2000, after: (t) => t.blur() },
  { id: '57-sheet-media-source', area: 'Sheets: Media', route: '/workflow/[serverId]/run/[workflowId]', how: 'Reference Image > Choose image', run: async (t) => (await node(t, '11'), t.tap(/^Choose image/)), settle: 1800 },
  { id: '58-sheet-media-source-server-step', area: 'Sheets: Media', route: '/workflow/[serverId]/run/[workflowId]', how: 'Choose image > Already on server', run: async (t) => (await node(t, '11'), await t.tap(/^Choose image/), t.tap(/^Already on server/)), settle: 2000 },
  {
    id: '59-toast-quick-action-enabled', area: 'Sheets: Toasts', route: '/workflow/[serverId]/run/[workflowId]', how: 'Reference Image > Quick action',
    run: async (t) => {
      await node(t, '11');
      await t.tap('Turn on quick action');
      t.enabledQuickAction = true;
    },
    settle: 500,
    after: async (t) => {
      if (!t.enabledQuickAction) return;
      t.enabledQuickAction = false;
      await t.tap('Turn off quick action');
    },
  },
  {
    id: '60-run-resolution-custom', area: 'Workflows & Run', route: '/workflow/[serverId]/run/[workflowId]', how: 'Empty Latent Image > Resolution > Custom without applying',
    run: async (t) => (await node(t, '5'), await t.tap(/^Resolution, \d+ by \d+/), t.tap('Custom')),
    settle: 800, after: (t) => t.tryPress('sheet-cancel', { last: true }),
  },
  { id: '61-run-history', area: 'Workflows & Run', route: '/workflow/[serverId]/run/history', how: 'Run > History', run: (t) => openHistory(t), settle: 2000 },
  {
    id: '62-run-history-select', area: 'Workflows & Run', route: '/workflow/[serverId]/run/history', how: 'Select two results',
    run: async (t) => (await openHistory(t), await t.press(/^Select$/, { last: true }), await t.sleep(700), await t.tap(/^Select image\b/, { index: 0 }), await t.sleep(300), t.tap(/^Select image\b/, { index: 0 })),
    after: (t) => t.tryPress(/^(Done|Cancel selection)$/),
  },
  { id: '63-media-viewer', area: 'Gallery', route: '/workflow/[serverId]/run/history (viewer)', how: 'Tap a result', run: async (t) => (await openHistory(t), t.tap(/^Preview image\b/, { index: 0 })), settle: 2200, after: (t) => t.tryPress(/^viewer-close$/) },
  {
    id: '64-confirm-delete-media', area: 'Sheets: Confirm', route: '/workflow/[serverId]/run/history (viewer)', how: 'Viewer > More actions > Delete (never confirmed)',
    run: async (t) => {
      await openHistory(t);
      await t.tap(/^Preview image\b/, { index: 0 });
      await t.sleep(2000);
      try {
        await t.menuItem('More actions', 'Delete');
      } catch {
        await t.press('More actions', { last: true });
        await t.sleep(400);
        await t.press(/^Delete$/, { last: true });
      }
    },
    settle: 1500, after: async (t) => (await t.tap('sheet-cancel'), await t.sleep(500), t.tryPress(/^viewer-close$/)),
  },

  // Gallery -------------------------------------------------------------------------------------
  { id: '65-gallery', area: 'Gallery', route: '/gallery', how: 'Studio > Gallery', run: (t) => t.open('/gallery'), settle: 2000 },
  {
    id: '65b-gallery-select', area: 'Gallery', route: '/gallery', how: 'Long-press a tile: selection mode',
    run: async (t) => (await t.open('/gallery'), await t.sleep(800), t.tap(/^Preview image\b/, { long: true, index: 0 })),
    settle: 1500, after: (t) => t.tryPress(/^(Done|Cancel selection)$/, { last: true }),
  },
  { id: '66-gallery-videos-empty', area: 'Gallery', route: '/gallery', how: 'Media type Videos', run: async (t) => (await t.open('/gallery'), t.press(/^Videos$/, { last: true })), after: (t) => t.press(/^All$/, { last: true }) },
  {
    id: '67-gallery-empty', area: 'Gallery', route: '/gallery', how: 'No media (assets hidden, restored after)',
    run: async (t) => (await t.save('media', 'assets', []), t.open('/gallery')),
    after: (t) => t.restore('media', 'assets'),
  },

  // Servers: offline and previous connections ------------------------------------------------------------------
  { id: '68-server-offline-workflows', area: 'Servers', route: '/workflow/[serverId]', how: 'Office A6000 with its local stub paused', run: (t) => offline(t, false), after: (t) => t.restartStub(t.runner.officePort) },
  {
    id: '68b-server-offline-cached', area: 'Servers', route: '/workflow/[serverId]', how: 'Office A6000 offline with local copies, last synced 2 h ago',
    run: (t) => offline(t, true), settle: 800, after: (t) => t.restartStub(t.runner.officePort),
  },
  {
    id: '68c-server-workflows-read-failed', area: 'Servers', route: '/workflow/[serverId]', how: 'Local stub responds with HTTP 500 for an empty library',
    run: async (t) => {
      t.stub.failWorkflowList(true);
      await t.save('servers', 'servers');
      const id = await t.eval(`globalThis.__audit.S.servers().getState().addServer({ name: 'Read-fail stub', host: '127.0.0.1', port: ${t.stub.port}, useSSL: 'Auto' })`);
      await t.open(`/workflow/${id}`);
      await t.waitText(/Couldn.t read the workflow list/, 20000);
    },
    settle: 800, after: (t) => t.stub.failWorkflowList(false),
  },
  {
    id: '69-server-cloud-workflows', area: 'Servers', route: '/workflow/[serverId]', how: 'Open a saved connection from an older release',
    run: openPreviousConnection, settle: 2500,
  },
  {
    id: '70-sheet-connection-cloud', area: 'Sheets: Server', route: '/', how: 'Connections > Edit a previous rental',
    run: (t) => openPreviousConnection(t, true), settle: 1800,
  },
  // Environments --------------------------------------------------------------------------------
  { id: '76-environments-list', area: 'Environments', route: '/explore', how: 'Studio > Settings > Environments', run: (t) => t.open('/explore') },
  { id: '77-environment-detail', area: 'Environments', route: '/templates/[id]', how: 'Open an editable Qwen example', run: (t) => t.openEnvironment(), settle: 1800 },
  { id: '78-sheet-edit-environment', area: 'Sheets: Environment', route: '/templates/[id]', how: 'Options > Edit environment', run: async (t) => (await environmentMenu(t), t.tap('environment-edit')), settle: 1800 },
  {
    id: '79-confirm-delete-environment', area: 'Sheets: Confirm', route: '/templates/[id]', how: 'Options > Delete environment, then cancel',
    run: async (t) => (await environmentMenu(t), t.tap('Delete environment')), expect: /Delete environment\?/,
    settle: 1500, after: (t) => t.tap('sheet-cancel'),
  },
  { id: '80-environment-models', area: 'Environments', route: '/environments/[id]/models', how: 'Environment > Models', run: (t) => t.openEnvironment('models') },
  { id: '81-model-details', area: 'Sheets: Details', route: '/environments/[id]/models', how: 'Tap the VAE model row', run: modelDetails, settle: 1600 },
  {
    id: '81b-toast-copied', area: 'Sheets: Toasts', route: '/environments/[id]/models', how: 'Model details > Copy download link to the test clipboard',
    run: async (t) => (await t.clipboard(''), await modelDetails(t), t.tap('Copy download link')), settle: 400,
  },
  { id: '82-add-model', area: 'Sheets: Add', route: '/environments/[id]/models', how: 'Add model', run: (t) => addResource(t, 'models'), settle: 1600, timeout: 25000 },
  {
    id: '83-add-model-filled', area: 'Sheets: Add', route: '/environments/[id]/models', how: 'Enter a sample repository without requesting a lookup',
    run: async (t) => (await addResource(t, 'models'), await t.waitInput('Owner/Repository'), t.type('Owner/Repository', 'fake-org/fake-model', { last: true })),
    settle: 1400, timeout: 25000,
  },
  {
    id: '84-model-type-picker', area: 'Sheets: Selectors', route: '/environments/[id]/models', how: 'Add model > Destination',
    run: async (t) => (await addResource(t, 'models'), t.tap(/^Destination: /)), settle: 1500, timeout: 25000,
  },
  {
    id: '85-environments-no-results', area: 'Environments', route: '/explore', how: 'Search environments for "zzflux"',
    run: async (t) => (await t.open('/explore'), await t.tap('environments-search'), await t.waitInput('Search environments'), await t.type('Search environments', 'zzflux'), t.blur()),
    after: (t) => t.type('Search environments', ''),
  },
  { id: '86-create-environment', area: 'Sheets: Add', route: '/explore', how: 'Add environment > Create environment', run: async (t) => (await t.open('/explore'), await t.tap('environment-add'), t.tap('environment-edit')), settle: 1800 },
  { id: '87-environment-extensions-empty', area: 'Environments', route: '/environments/[id]/extensions', how: 'Environment > Extensions (0)', run: (t) => t.openEnvironment('extensions') },
  { id: '88-add-extension', area: 'Sheets: Add', route: '/environments/[id]/extensions', how: 'Add extension', run: (t) => addResource(t, 'extensions'), settle: 1500 },
  { id: '89-environment-extensions', area: 'Environments', route: '/environments/[id]/extensions', how: 'Two example extensions on a temporary copy', run: extensions },
  {
    id: '90-extension-details', area: 'Sheets: Details', route: '/environments/[id]/extensions', how: 'Tap an extension row',
    run: async (t) => (await extensions(t), t.tap(/ComfyUI-FakeNodes/)), settle: 1500,
  },
  { id: '91-environment-workflows', area: 'Environments', route: '/environments/[id]/workflows', how: 'Environment > Workflows', run: (t) => t.openEnvironment('workflows') },
  { id: '92-env-workflow-details', area: 'Sheets: Details', route: '/environments/[id]/workflows', how: 'Tap a workflow row', run: workflowDetails, settle: 1500 },
  {
    id: '93-env-workflow-all-nodes', area: 'Sheets: Details', route: '/environments/[id]/workflows', how: 'Workflow details > All nodes',
    run: async (t) => (await workflowDetails(t), t.tap(/^All \d+ nodes$/)), settle: 1500,
  },
  { id: '94-env-add-workflow', area: 'Sheets: Add', route: '/environments/[id]/workflows', how: 'Add workflow', run: (t) => addResource(t, 'workflows'), settle: 1500 },
  { id: '94b-env-copy-option', area: 'Sheets: Environment', route: '/templates/[id]', how: 'Show Save a copy without creating another record', run: async (t) => (await environmentMenu(t), t.ready('environment-copy')) },
  { id: '94c-env-agent', area: 'Environments', route: '/agent', how: 'Ask the assistant about this environment', run: async (t) => (await environmentMenu(t), await t.tap('environment-ask'), t.waitRoute(/^\/agent$/)), settle: 1800 },

  // Settings ------------------------------------------------------------------------------------
  { id: '101-settings', area: 'Settings', route: '/settings', how: 'Studio > Settings', run: (t) => t.open('/settings') },
  { id: '102-settings-ai-assistant', area: 'Settings', route: '/settings/ai-assistant', how: 'Settings > AI assistant (fake key)', run: (t) => t.open('/settings/ai-assistant') },
  {
    id: '102b-custom-prompt-sheet', area: 'Settings', route: '/settings/ai-assistant', how: 'AI assistant > Edit custom prompt',
    run: async (t) => (await t.open('/settings/ai-assistant'), t.tap('workflow-prompt')), settle: 1800,
  },
  {
    id: '103-ai-provider-picker', area: 'Settings', route: '/settings/ai-assistant', how: 'Tap Provider: the picker opens over Settings',
    run: async (t) => (await t.open('/settings/ai-assistant'), t.tap('assistant-provider')), expect: /Google Gemini/, settle: 1800,
  },
  {
    id: '104-ai-model-cleared', area: 'Settings', route: '/settings/ai-assistant', how: 'Switch the draft provider without saving',
    run: async (t) => (await t.open('/settings/ai-assistant'), await t.tap('assistant-provider'), t.tap(/^Anthropic/)), settle: 1500,
  },
  { id: '105-settings-keys', area: 'Settings', route: '/settings/keys', how: 'Settings > Keys & tokens', run: (t) => t.open('/settings/keys') },
  {
    id: '106-key-sheet', area: 'Settings', route: '/settings/ai-assistant', how: 'Open details for the fixture provider key',
    run: async (t) => (await t.open('/settings/ai-assistant'), t.tap('assistant-key')), expect: /Test again/, settle: 1800,
  },
  {
    id: '106b-key-sheet-add', area: 'Settings', route: '/settings/keys', how: 'Keys & tokens > Add on the Hugging Face row: an empty key sheet',
    run: async (t) => (await t.open('/settings/keys'), await t.sleep(800), t.press(/^Add Hugging Face/, { last: true })), settle: 1800,
  },
  { id: '107-settings-about', area: 'Settings', route: '/settings/about', how: 'About Comfy Portal, installed build when available', run: (t) => t.open('/settings/about') },
  { id: '109-settings-history-workflows', area: 'Settings', route: '/settings/history-workflows', how: 'Settings > History workflows', run: (t) => t.open('/settings/history-workflows') },
  {
    id: '110-history-workflow-details', area: 'Settings', route: '/settings/history-workflows', how: 'Tap a row: the details sheet opens over Settings',
    run: async (t) => (await t.open('/settings/history-workflows'), t.press(/Cabin SD1.5 batch/, { last: true })), expect: /Delete from history/, settle: 1800,
  },
  { id: '111-settings-guide', area: 'Settings', route: '/settings/guide', how: 'Settings > Connection guide', run: (t) => t.open('/settings/guide'), settle: 4000 },
  { id: '112-settings-privacy', area: 'Settings', route: '/settings/legal/privacy', how: 'Settings > About > Privacy policy', run: (t) => t.open('/settings/legal/privacy'), settle: 4000 },
  { id: '113-settings-terms', area: 'Settings', route: '/settings/legal/terms', how: 'Settings > About > Terms of service', run: (t) => t.open('/settings/legal/terms'), settle: 4000 },

  // Servers: sync notices, empty ---------------------------------------------
  { id: '115-server-workflows-sync-notices', area: 'Workflows & Run', route: '/workflow/[serverId]', how: 'Local update available and source removed examples', run: (t) => sourceNotice(t) },
  { id: '116-workflow-update-sheet', area: 'Sheets: Workflow source', route: '/workflow/[serverId]', how: 'Manage workflow > Update available', run: (t) => sourceNotice(t, 'update') },
  {
    id: '117-confirm-replace-local', area: 'Sheets: Confirm', route: '/workflow/[serverId]', how: 'Update > Replace local version, then cancel',
    run: async (t) => (await sourceNotice(t, 'update'), t.tap('Replace local version')),
    expect: /Replace local changes\?/, after: (t) => t.tap('sheet-cancel'),
  },
  { id: '118-workflow-source-removed', area: 'Sheets: Workflow source', route: '/workflow/[serverId]', how: 'Manage workflow > Keep local copy, stop at the review', run: (t) => sourceNotice(t, 'missing') },
  {
    id: '120-studio-empty', area: 'Studio', route: '/', how: 'No saved connections (fixture restored after)',
    run: async (t) => (await t.save('servers', 'servers', []), t.open('/')),
    after: (t) => t.restore('servers', 'servers'),
  },
];

async function openAgent(t) {
  await t.save('conv', 'currentId', 'conv-1');
  await t.open('/agent');
  await t.waitText(/Yes, go ahead/, 8000);
}
async function openServer(t) {
  await t.open(server(t, 0));
  await t.ready('workflow-card-' + t.ids.wid0);
}
async function addWorkflow(t) {
  await openServer(t);
  await t.tap('studio-add-workflow');
  await t.ready(/^From clipboard/);
}
async function openHistory(t) {
  await openRun(t);
  await t.tap('run-history');
  await t.waitRoute(/\/run\/history$/, 8000);
  await t.ready(/^Preview image\b/);
}
async function environmentMenu(t) {
  await t.openEnvironment();
  await t.tap('environment-menu');
}
async function addResource(t, resource) {
  await t.openEnvironment(resource);
  await t.tap('environment-add-resource');
}
async function modelDetails(t) {
  await t.openEnvironment('models');
  await t.tap(/qwen_image_2\.1_vae/);
}
async function workflowDetails(t) {
  await t.openEnvironment('workflows');
  await t.tap(/Qwen Image 2.1 · Edit/);
}
function extensions(t) {
  return t.openEnvironment('extensions', [
    'https://github.com/fake-org/ComfyUI-FakeNodes',
    'https://github.com/example/comfyui-example-upscale-pack-with-a-long-name',
  ]);
}
