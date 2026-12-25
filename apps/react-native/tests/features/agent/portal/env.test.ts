import { pauseEnvironmentWrite } from '../../../support/environment-write';
import { useEnvironmentStore } from '@/features/cloud/stores/environment-store';
import { shell } from './run';
import { resetKeys, seedKeys } from '../../../support/keys';

jest.mock('@/services/secure-store', () => jest.requireActual('../../../support/fake-keychain').secureStoreModule);

jest.mock('@/utils/uuid', () => {
  let next = 0;
  return { generateUUID: () => `id-${++next}` };
});

const version = {
  id: 3372040,
  modelId: 2958896,
  name: 'V4.0 Base',
  baseModel: 'Qwen Image 2.1',
  model: { name: 'Noct-Q', type: 'Checkpoint' },
  files: [
    {
      id: 1,
      name: 'noct_fp16.safetensors',
      sizeKB: 1000,
      primary: true,
      type: 'Model',
      metadata: { fp: 'fp16', size: 'full', format: 'SafeTensor' },
    },
    {
      id: 2,
      name: 'noct_bf16.safetensors',
      sizeKB: 2000,
      type: 'Model',
      metadata: { fp: 'bf16', size: 'full', format: 'SafeTensor' },
    },
  ],
};

beforeEach(async () => {
  useEnvironmentStore.setState({ environments: [] });
  resetKeys();
  await seedKeys({ civitai: 'civ' });
  jest.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = String(input);
    if (url === 'https://civitai.com/api/v1/model-versions/3372040') return new Response(JSON.stringify(version));
    if (url.startsWith('https://huggingface.co/api/models/Comfy-Org/Qwen-Image-2.1/tree/main'))
      return new Response(
        JSON.stringify([
          { type: 'file', path: 'vae/qwen_image_2.1_vae_bf16.safetensors', size: 10, lfs: { size: 675509688 } },
          { type: 'file', path: 'README.md', size: 10 },
        ]),
      );
    throw new Error(`unexpected fetch ${url}`);
  });
});
afterEach(() => jest.restoreAllMocks());

test('create, list, get, update and remove environments by name', async () => {
  const run = shell();
  const created = await run(`portal env create --name "Qwen studio" --description 'edit work'`);
  expect(created.exitCode).toBe(0);
  expect(created.json).toMatchObject({ name: 'Qwen studio', description: 'edit work', models: [], unknownSizes: 0 });
  expect(created.json).not.toHaveProperty('diskGb');
  expect((await run('portal env schema')).json.properties).toHaveProperty('workflows');
  expect((await run('portal env list | jq -r ".[].name"')).stdout).toBe('Qwen studio\n');
  expect((await run('portal env get qwen')).json.name).toBe('Qwen studio');
  await run('portal env update qwen --name "Qwen 2.1"');
  expect((await run('portal env get "Qwen 2.1"')).json.description).toBe('edit work');
  const copy = await run('portal env copy qwen');
  expect(copy.json.name).toBe('Qwen 2.1 copy');
  const ambiguous = await run('portal env get qwen');
  expect(ambiguous.exitCode).toBe(3);
  expect(ambiguous.stderr).toContain('matches 2 environments');
  expect((await run('portal env rm "Qwen 2.1 copy"')).exitCode).toBe(0);
  expect((await run('portal env get nope')).exitCode).toBe(3);
});

test('model files lists every Civitai file; add picks by flag and replaces by filename', async () => {
  const run = shell();
  await run('portal env create --name Studio');
  const files = await run('portal model files civitai:3372040');
  expect(files.json).toMatchObject({ baseModel: 'Qwen Image 2.1', folder: 'checkpoints' });
  expect(files.json.files.map((file: any) => [file.name, file.url])).toEqual([
    ['noct_fp16.safetensors', 'https://civitai.com/api/download/models/3372040?fileId=1'],
    ['noct_bf16.safetensors', 'https://civitai.com/api/download/models/3372040?fileId=2'],
  ]);
  const added = await run('portal env model add studio civitai:3372040 --fp bf16 --folder diffusion_models');
  expect(added.json).toMatchObject({
    replaced: false,
    baseModel: 'Qwen Image 2.1',
    model: { type: 'diffusion_models', filename: 'noct_bf16.safetensors', sizeBytes: 2000 * 1024 },
  });
  const again = await run(
    'portal env model add studio "https://civitai.com/api/download/models/3372040?fileId=2" --folder diffusion_models',
  );
  expect(again.json.replaced).toBe(true);
  expect((await run('portal env get studio')).json.models).toHaveLength(1);
  expect((await run('portal env model rm studio noct_bf16.safetensors')).exitCode).toBe(0);
});

test('Hugging Face repos list files with a folder guessed from the layout', async () => {
  const run = shell();
  await run('portal env create --name Studio');
  const added = await run('portal env model add studio hf:Comfy-Org/Qwen-Image-2.1');
  expect(added.json.model).toMatchObject({
    type: 'vae',
    filename: 'qwen_image_2.1_vae_bf16.safetensors',
    url: 'https://huggingface.co/Comfy-Org/Qwen-Image-2.1/resolve/main/vae/qwen_image_2.1_vae_bf16.safetensors',
  });
});

test('ambiguity and bad input fail with the documented exit codes', async () => {
  const run = shell();
  await run('portal env create --name Studio');
  const twoFiles = await run('portal env model add studio civitai:3372040 --format SafeTensor');
  expect(twoFiles.exitCode).toBe(4);
  expect(twoFiles.stderr).toContain('2 files match');
  expect((await run('portal env ext add studio https://gitlab.com/a/b')).exitCode).toBe(4);
  expect((await run('portal env ext add studio https://github.com/rgthree/rgthree-comfy.git')).json).toMatchObject({
    added: true,
    extension: 'https://github.com/rgthree/rgthree-comfy',
  });
  expect((await run('portal env frobnicate')).exitCode).toBe(2);
  expect((await run('portal env get')).exitCode).toBe(2);
  expect((await run('portal env create --bogus 1')).exitCode).toBe(2);
});

test('workflows go in and out as API JSON; export round-trips through import', async () => {
  const run = shell();
  await run('portal env create --name Studio');
  const graph = JSON.stringify({ '1': { class_type: 'KSampler', inputs: { seed: 1 } } });
  expect((await run(`echo '${graph}' | portal env workflow add studio "Text to image"`)).json).toMatchObject({
    nodes: 1,
    replaced: false,
  });
  expect((await run('portal env workflow get studio text')).json['1'].inputs.seed).toBe(1);
  expect((await run(`echo '{"1":{"inputs":{}}}' | portal env workflow add studio Broken`)).exitCode).toBe(4);
  const imported = await run('portal env export studio | portal env import');
  expect(imported.json).toMatchObject({ name: 'Studio copy', workflows: [{ name: 'Text to image', nodes: 1 }] });
});

test('help and --text are available everywhere', async () => {
  const run = shell();
  expect((await run('portal help env')).stdout).toContain('portal env model add <env> <url>');
  expect((await run('portal env model --help')).stdout).toContain('portal env model rm <env> <filename | url>');
  await run('portal env create --name Studio');
  expect((await run('portal env list --text')).stdout).toMatch(/^id\s+name\s+description/);
});

test('linked models and workflows stay independent when a copy is edited', async () => {
  const run = shell();
  await run('portal env create --name Studio');
  await run('portal env model add studio https://example.com/a.safetensors --folder checkpoints');
  await run('portal env ext add studio https://github.com/example/Nodes');
  const graph = JSON.stringify({ '1': { class_type: 'KSampler', inputs: { seed: 123 } } });
  await run(`echo '${graph}' | portal env workflow add studio Sample`);
  const copy = (await run('portal env copy studio --name Travel')).json;
  await run('portal env model add travel https://mirror.example.com/a.safetensors --folder checkpoints');
  await run('portal env ext rm travel https://github.com/example/nodes.git/');
  await run('portal env workflow rm travel Sample');
  expect((await run(`portal env get ${copy.id}`)).json).toMatchObject({
    models: [{ url: 'https://mirror.example.com/a.safetensors' }],
    extensions: [],
    workflows: [],
  });
  expect((await run('portal env get studio')).json).toMatchObject({
    models: [{ url: 'https://example.com/a.safetensors' }],
    extensions: ['https://github.com/example/Nodes'],
    workflows: [{ name: 'Sample', nodes: 1 }],
  });
});

test('resolving an external link merges with newer local edits and never restores a deleted environment', async () => {
  const run = shell();
  const { id } = (await run('portal env create --name Studio')).json;
  const store = useEnvironmentStore.getState();
  jest.mocked(fetch).mockImplementationOnce(async () => {
    await store.updateEnvironment(id, { models: [{ type: 'vae', url: 'https://example.com/added.safetensors' }] });
    return new Response(JSON.stringify(version));
  });
  const result = await run('portal env model add studio civitai:3372040');
  expect(result.exitCode).toBe(0);
  expect(store.getEnvironment(id)?.models).toHaveLength(2);
  jest.mocked(fetch).mockImplementationOnce(async () => {
    await store.removeEnvironment(id);
    return new Response(JSON.stringify(version));
  });
  expect((await run('portal env model add studio civitai:3372040')).exitCode).toBe(3);
  expect(store.getEnvironment(id)).toBeUndefined();
});

test.each([false, true])('a conflicting folder edit leaves both models intact (reversed %s)', async (reverse) => {
  const run = shell();
  const first = { url: 'https://example.com/file.safetensors', type: 'vae' };
  const second = { url: 'https://mirror.example.com/file.safetensors', type: 'loras' };
  const store = useEnvironmentStore.getState();
  const id = await store.addEnvironment({
    name: 'Studio',
    description: '',
    extensions: [],
    workflows: [],
    models: reverse ? [second, first] : [first, second],
  });
  const original = store.getEnvironment(id);
  const blocked = await run(`portal env model add studio ${first.url} --folder loras`);
  expect(blocked.exitCode).toBe(4);
  expect(blocked.stderr).toContain('No models changed');
  expect(store.getEnvironment(id)).toBe(original);
  const ambiguous = await run('portal env model rm studio file.safetensors');
  expect(ambiguous.exitCode).toBe(3);
  expect(store.getEnvironment(id)).toBe(original);
  expect((await run(`portal env model rm studio ${first.url}`)).exitCode).toBe(0);
  expect(store.getEnvironment(id)?.models).toEqual([second]);
});

test.each([
  { models: [{ url: 'https://u:never-echo@example.com/a.sft', type: 'vae' }] },
  {
    models: [
      { url: 'https://example.com/a.sft', type: 'vae', pageUrl: 'https://civitai.com/models/2?token=never-echo' },
    ],
  },
  { extensions: ['https://github.com/owner/repo?API_KEY=never-echo'] },
])(
  'rejects links carrying credentials across Agent JSON writes and handles older stored links privately (case %#)',
  async (links) => {
    const run = shell();
    await run('portal env create --name Studio');
    const studio = useEnvironmentStore.getState().environments[0];
    const unsaved = { ...studio, ...links };
    const file = JSON.stringify({ kind: 'comfy-portal-environment', version: 2, environment: unsaved });
    const body = JSON.stringify(unsaved);
    for (const command of [
      `echo '${body}' | portal env create`,
      `echo '${body}' | portal env update studio`,
      `echo '${file}' | portal env import`,
    ]) {
      const res = await run(command);
      expect(res.exitCode).toBe(4);
      expect(res.stderr).toContain('Remove credentials');
      expect(res.stderr + res.stdout).not.toContain('never-echo');
      expect(useEnvironmentStore.getState().environments).toEqual([studio]);
    }
    useEnvironmentStore.setState({ environments: [unsaved] });
    const result = await run('portal env get studio');
    expect(result.stdout).toContain('link hidden');
    expect(result.stdout).not.toContain('never-echo');
    for (const action of ['copy', 'export']) {
      const res = await run(`portal env ${action} studio`);
      expect(res.exitCode).toBe(4);
      expect(res.stderr).toContain('Remove credentials');
      expect(res.stderr + res.stdout).not.toContain('never-echo');
    }
    expect(JSON.stringify(useEnvironmentStore.getState().environments[0])).toBe(body);
    expect(useEnvironmentStore.getState().environments).toHaveLength(1);
  },
);

test('refuses credentials before resolving individual Agent links or checking their downloads', async () => {
  const run = shell();
  await run('portal env create --name Studio');
  for (const command of [
    'portal env model add studio https://civitai.com/api/download/models/3372040?token=never-echo --check',
    'portal env model add studio https://huggingface.co/org/name/resolve/main/a.sft?apiKey=never-echo',
    'portal env model add studio https://example.com/a.sft?auth=never-echo --folder vae',
    'portal env ext add studio https://github.com/owner/repo?private_token=never-echo',
  ]) {
    const res = await run(command);
    expect(res.exitCode).toBe(4);
    expect(res.stderr).toContain('Remove credentials');
    expect(res.stderr + res.stdout).not.toContain('never-echo');
  }
  expect(globalThis.fetch).not.toHaveBeenCalled();
  expect(useEnvironmentStore.getState().environments[0]).toMatchObject({ models: [], extensions: [] });
});

test('Agent read, replacement and removal reject ambiguous entries in older files without modifying any of them', async () => {
  const run = shell();
  const store = useEnvironmentStore.getState();
  const model = { url: 'https://example.com/shared.sft', type: 'vae' };
  const graph = (seed: number) => ({ '1': { id: '1', class_type: 'Sample', _meta: undefined, inputs: { seed } } });
  const id = await store.addEnvironment({
    name: 'Studio',
    description: '',
    models: [
      { ...model, filename: 'first.sft' },
      { ...model, filename: 'second.sft' },
    ],
    extensions: ['https://github.com/team/nodes', 'https://github.com/team/nodes.git'],
    workflows: [
      { name: 'Night', data: graph(1) },
      { name: 'Night', data: graph(2) },
    ],
  });
  const original = store.getEnvironment(id);
  for (const command of [
    'portal env workflow get studio Night',
    'portal env workflow rm studio Night',
    `echo '${JSON.stringify(graph(3))}' | portal env workflow add studio Night`,
    'portal env ext rm studio https://github.com/team/nodes',
    `portal env model rm studio ${model.url}`,
  ]) {
    const result = await run(command);
    expect(result.exitCode).toBe(3);
    expect(result.stderr).toContain('Multiple');
    expect(store.getEnvironment(id)).toBe(original);
  }
  expect((await run('portal env model rm studio second.sft')).exitCode).toBe(0);
  expect(store.getEnvironment(id)!.models.map((item) => item.filename)).toEqual(['first.sft']);
});

test('an Agent edit reports success only after persistence and can retry a rejected save without exposing disk details', async () => {
  const run = shell();
  await run('portal env create --name Studio');
  const disk = pauseEnvironmentWrite();
  let complete = false;
  const pending = run('portal env update Studio --name Night').then((answer) => {
    complete = true;
    return answer;
  });
  expect(await disk.started).toBe('cp-environments-v2');
  expect(complete).toBe(false);
  disk.reject();
  const failed = await pending;
  expect(failed.exitCode).not.toBe(0);
  expect(failed.stderr).toMatch(/save|again/i);
  expect(failed.stderr).not.toContain('fake-private-disk-error');
  expect((await run('portal env get Studio')).json.name).toBe('Studio');
  const retry = pauseEnvironmentWrite();
  const saved = run('portal env update Studio --name Night');
  await retry.started;
  retry.finish();
  expect((await saved).json.name).toBe('Night');
  await useEnvironmentStore.persist.rehydrate();
  expect((await run('portal env list')).json).toEqual([expect.objectContaining({ name: 'Night' })]);
});
