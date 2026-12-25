import {
  environmentContentSchema,
  environmentFileError,
  exportEnvironment,
  parseEnvironmentFile,
} from '@/features/cloud/utils/environment-io';
import type { Environment } from '@/features/cloud/types';
const recipe: Environment = {
  id: 'env',
  name: 'Studio',
  description: '',
  models: [],
  workflows: [],
  extensions: [],
  createdAt: '',
  updatedAt: '',
};
test('portable exports omit local identity and hardware, and round trip validated content', () => {
  const data = JSON.parse(exportEnvironment({ ...recipe, diskGb: 80 } as Environment));
  expect(data.environment).not.toHaveProperty('id');
  expect(data.environment).not.toHaveProperty('diskGb');
  expect(parseEnvironmentFile(JSON.stringify(data)).name).toBe('Studio');
});
test('invalid model sizes, traversal filenames and malformed workflows cannot enter storage', () => {
  for (const invalid of [
    { models: [{ url: 'https://example.com/a', type: 'checkpoints', sizeBytes: -1 }] },
    { models: [{ url: 'https://example.com/a', type: 'checkpoints', filename: '@/features/cloud/a' }] },
    { workflows: [{ name: 'broken', data: { '1': { inputs: [] } } }] },
    { extensions: ['https://github.com'] },
  ])
    expect(() => environmentContentSchema.parse({ ...recipe, ...invalid })).toThrow();
});
test('unknown future export versions fail instead of silently losing fields', () => {
  expect(() =>
    parseEnvironmentFile(
      JSON.stringify({
        kind: 'comfy-portal-environment',
        version: 99,
        environment: recipe,
      }),
    ),
  ).toThrow();
});

test('validated environment graphs do not share input references with an import draft', () => {
  const graph = { '1': { class_type: 'KSampler', inputs: { seed: 42 } } };
  const validated = environmentContentSchema.parse({ ...recipe, workflows: [{ name: 'Portrait', data: graph }] });
  graph['1'].inputs.seed = 99;
  expect(validated.workflows[0].data['1'].inputs.seed).toBe(42);
});

test('existing exports import unchanged: disk size is chosen at launch, not stored in the recipe', () => {
  const { id: _id, createdAt: _created, updatedAt: _updated, ...content } = recipe;
  const model = { url: 'https://example.com/a.safetensors', type: 'loras' };
  const file = {
    kind: 'comfy-portal-environment',
    version: 2,
    environment: { ...content, diskGb: 120, models: [model] },
  };
  const parsed = parseEnvironmentFile(JSON.stringify(file));
  expect(parsed).not.toHaveProperty('diskGb');
  expect(parsed.models).toEqual([model]);
});

test('import errors say what is wrong without exposing parser internals', () => {
  const reason = (text: string) => {
    try {
      parseEnvironmentFile(text);
    } catch (error) {
      return environmentFileError(error);
    }
    throw new Error('expected the file to be rejected');
  };
  expect(reason('{not json')).toBe('The file is not valid JSON.');
  expect(reason(JSON.stringify({ kind: 'comfy-workflow', version: 2, environment: recipe }))).toBe(
    'Choose a Comfy Portal environment file.',
  );
  expect(reason(JSON.stringify(recipe))).toBe('Choose a Comfy Portal environment file.');
  const { id: _id, createdAt: _created, updatedAt: _updated, ...content } = recipe;
  const badExtension = { ...content, extensions: ['https://gitlab.com/owner/repo'] };
  expect(reason(JSON.stringify({ kind: 'comfy-portal-environment', version: 2, environment: badExtension }))).toBe(
    'extensions › 0: Use a GitHub repository URL.',
  );
});

const privateLinks = [
  { models: [{ url: 'https://user:private@example.com/a.sft', type: 'vae' }] },
  { models: [{ url: 'https://example.com/a.sft?to%6ben=private', type: 'vae' }] },
  {
    models: [{ url: 'https://example.com/a.sft', type: 'vae', pageUrl: 'https://civitai.com/models/1?apiKey=private' }],
  },
  {
    models: [
      { url: 'https://example.com/a.sft', type: 'vae', pageUrl: 'https://huggingface.co/x/y#access_token=private' },
    ],
  },
  { extensions: ['https://github.com/owner/repo?access_token=private'] },
  { extensions: ['https://user:private@github.com/owner/repo'] },
];

test.each(privateLinks)(
  'blocks credential-bearing links on import and export without exposing or mutating them (case %#)',
  (links) => {
    const item = { ...recipe, ...links };
    const original = JSON.stringify(item);
    const input = JSON.stringify({ kind: 'comfy-portal-environment', version: 2, environment: item });
    for (const action of [() => exportEnvironment(item), () => parseEnvironmentFile(input)]) {
      expect(action).toThrow(/Remove credentials/);
      try {
        action();
      } catch (failure) {
        expect(String(failure)).not.toContain('private');
        expect(environmentFileError(failure)).not.toContain('private');
        expect(environmentFileError(failure)).toMatch(/^(models|extensions) › 0.*Remove credentials/);
      }
    }
    expect(JSON.stringify(item)).toBe(original);
  },
);

test('version, revision and file selectors survive portable export and import', () => {
  const models = [
    {
      url: 'https://civitai.com/api/download/models/123?fileId=42&format=SafeTensor',
      type: 'vae',
      pageUrl: 'https://civitai.com/models/1?modelVersionId=123',
    },
    { url: 'https://huggingface.co/org/repo/resolve/v1/vae/a.sft?download=true', type: 'vae' },
  ];
  expect(parseEnvironmentFile(exportEnvironment({ ...recipe, models })).models).toEqual(models);
});

test('the original local workflow basename stays on its device and survives sharing unchanged', () => {
  const work = {
    name: 'Forest',
    source: 'file' as const,
    sourceFile: 'Previous-work.json',
    data: { '1': { id: '1', class_type: 'Loader', inputs: {}, _meta: undefined } },
  };
  const text = exportEnvironment({ ...recipe, workflows: [work] });
  expect(work.sourceFile).toBe('Previous-work.json');
  expect(text).not.toMatch(/Previous-work|sourceFile/);
  const input = JSON.parse(text);
  input.environment.workflows[0].sourceFile = 'From-elsewhere.json';
  expect(parseEnvironmentFile(JSON.stringify(input)).workflows[0]).not.toHaveProperty('sourceFile');
});
