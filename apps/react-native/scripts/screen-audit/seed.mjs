// Only ../e2e/fixture.mjs calls seed, after checking the simulator and reserving a one-run slot.
import { workflow, workflow2, bigWorkflow } from './fake-data.mjs';

// The workflow parser stamps each node with its id on import; seeded data has to carry it too.
const withIds = (w) => Object.fromEntries(Object.entries(w).map(([k, v]) => [k, { ...v, id: k }]));

// The key index is ready once the app has read the vault at startup (services/secrets/startup.ts); fake keys
// written before then could be overwritten by the startup's own pass.
const STORES_HYDRATED = `['servers','workflows','media','ai','chat','conv','env','keys','display'].every((k) => { const s = A.S[k](); return s && (!s.persist || s.persist.hasHydrated()); }) && A.S.keys().getState().ready`;

/** Waits until every persisted store has hydrated, loading lazy store modules first. */
export async function waitForStores(app, timeout = 20000) {
  await app.waitFor(`(() => { const A = globalThis.__audit; return ${STORES_HYDRATED}; })()`, timeout, 400);
}

export function checkPorts(ports) {
  if (ports.length !== 2 || ports[0] === ports[1] || ports.some((p) => !Number.isInteger(p) || p < 1 || p > 65535))
    throw new Error('expected two distinct local stub ports');
}

export async function seed(app, { comfyPort, cloudPort, e2eKeyId } = {}) {
  checkPorts([comfyPort, cloudPort]);
  if (!/^ai\.openai-compatible\.e2e-[0-9a-f]{32}$/.test(e2eKeyId))
    throw new Error('seed requires a one-run fixture slot');
  await waitForStores(app);
  const data = JSON.stringify({ w1: withIds(workflow), w2: withIds(workflow2), big: withIds(bigWorkflow) });
  return app.job(
    `
    const d = ${data};
    const now = Date.now();
    const keyId = ${JSON.stringify(e2eKeyId)};
    await A.M('src/features/keys/services/keys.ts').storeKey(keyId, 'sk-ant-FAKE-000000000000');
    const servers = A.S.servers().getState();
    const a = servers.addServer({ name: 'Studio 4090', host: '127.0.0.1', port: ${comfyPort}, useSSL: 'Auto' });
    const b = servers.addServer({ name: 'Office A6000', host: 'localhost', port: ${cloudPort}, useSSL: 'Auto' });
    const c = servers.addServer({ name: 'vast · RTX 5090', host: '127.0.0.1', port: ${cloudPort}, useSSL: 'Auto' });
    A.S.servers().getState().refreshServers();

    const W = A.S.workflows().getState();
    W.addWorkflow({ name: 'Lighthouse SDXL + Upscale', data: d.w1, serverId: a, addMethod: 'file', lastUsed: new Date(now - 3600e3) });
    W.addWorkflow({ name: 'Cabin SD1.5 batch', data: d.w2, serverId: a, addMethod: 'clipboard', lastUsed: new Date(now - 86400e3 * 2) });
    W.addWorkflow({ name: 'Portrait retouch (very long workflow name that should wrap or truncate somewhere)', data: d.w2, serverId: a, addMethod: 'url' });
    W.addWorkflow({ name: 'Qwen Image 2.1 text-to-image', data: d.w1, serverId: c, addMethod: 'preset' });
    // The large workflow used by scripts/perf/nav-bench.mjs --scenario run.
    W.addWorkflow({ name: 'Harbour 50 nodes · subgraphs', data: d.big, serverId: a, addMethod: 'file', lastUsed: new Date(now - 7200e3) });
    const wf = A.S.workflows().getState().workflow;
    const examples = ['Lighthouse SDXL + Upscale', 'Cabin SD1.5 batch'].map((name) =>
      wf.find((w) => w.serverId === a && w.name === name));

    // Gallery: eight results "downloaded" from the stub's /view.
    const IS = A.M('src/services/image-storage.ts');
    for (let i = 0; i < 8; i++) {
      const w = examples[i % 2];
      await IS.saveGeneratedMedia({ serverId: a, workflowId: w.id, workflow: w.data, promptId: 'p-hist-' + i,
        mediaUrl: 'http://127.0.0.1:${comfyPort}/view?filename=' + 'x'.repeat(i) + 'lighthouse_' + i + '.png&subfolder=portal&type=output' });
    }

    // Fake AI provider, four agent conversations and one workflow-assistant chat.
    await A.S.ai().getState().setProvider({ type: 'openai-compatible', name: 'Local example',
      endpointUrl: 'http://127.0.0.1:${cloudPort}/v1', modelName: 'local-example', temperature: 0.7 }, keyId);
    const CS = A.S.chat();
    const u = (id, t) => ({ id, role: 'user', parts: [{ type: 'text', text: t }] });
    const as = (id, parts) => ({ id, role: 'assistant', parts });
    const set = (cid, msgs, ago) => {
      CS.getState().setMessages('agent', cid, msgs);
      CS.setState((s) => ({ sessions: { ...s.sessions, ['agent:' + cid]: { ...s.sessions['agent:' + cid], lastUpdated: now - ago } } }));
    };
    set('conv-1', [
      u('m1', 'Can I reuse my Qwen environment for portraits?'),
      as('m2', [{ type: 'step-start' }, { type: 'text', text: 'I will check your saved environments.' },
        { type: 'tool-bash', toolCallId: 't1', state: 'output-available', input: { short_description: 'List saved environments', command: 'portal env list --text' },
          output: 'exit 0\\nstdout:\\nNAME                 MODELS  WORKFLOWS\\nQwen Image 2.1       4       3\\nMiniMax H3 Turbo     4       2' },
        { type: 'step-start' }, { type: 'text', text: 'The Qwen environment includes **three workflows**. Would you like me to find the portrait workflow?' }]),
      u('m3', 'Yes, go ahead'),
      as('m4', [{ type: 'step-start' }, { type: 'tool-bash', toolCallId: 't2', state: 'output-error', input: { short_description: 'Find the portrait workflow', command: 'portal env workflow get Qwen Portrait' },
          errorText: 'exit 3: no workflow named Portrait' },
        { type: 'text', text: 'I could not find a saved Portrait workflow. You can add one to a copy of this environment.' }]),
    ], 600e3);
    set('conv-2', [u('m1', 'Why does my KSampler output look washed out?'), as('m2', [{ type: 'text', text: 'Washed-out output usually means the VAE is mismatched. Try \`sdxl_vae.safetensors\` and keep CFG between 5 and 7.' }])], 86400e3 * 1.2);
    set('conv-3', [u('m1', 'Summarise my last 5 runs on Studio 4090'), as('m2', [{ type: 'text', text: 'Five runs, four succeeded. Average 42 s per image.' }])], 86400e3 * 4);
    set('conv-4', [u('m1', 'Compare FreeU settings for portraits'), as('m2', [{ type: 'text', text: 'b1 1.3, b2 1.4 is a good start.' }])], 86400e3 * 20);
    A.S.conv().getState().open('conv-1');
    CS.getState().setMessages(a, examples[0].id, [
      u('w1', 'Make it moodier and lower the CFG a little'),
      as('w2', [{ type: 'step-start' },
        { type: 'tool-update_node_input', toolCallId: 'u1', state: 'output-available', input: { nodeId: '6', inputKey: 'text', value: 'a lighthouse on a basalt cliff at night, storm clouds, rain, volumetric fog' }, output: 'Updated Positive Prompt.text' },
        { type: 'tool-update_node_input', toolCallId: 'u2', state: 'output-available', input: { nodeId: '3', inputKey: 'cfg', value: 5.5 }, output: 'Updated KSampler.cfg: 6.5 → 5.5' },
        { type: 'text', text: 'Done. I switched the scene to night with storm clouds and rain, and lowered **CFG** from 6.5 to 5.5 so the fog renders softer. Generate when ready.' }]),
    ]);

    A.setTheme('dark');
    return { servers: A.S.servers().getState().servers.length, workflows: wf.length, media: A.S.media().getState().assets.length,
      serverIds: [a, b, c] };
  `,
    60000,
  );
}
