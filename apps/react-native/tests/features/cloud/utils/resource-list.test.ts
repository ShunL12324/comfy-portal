import type { Environment } from '@/features/cloud/types';
import {
  resourceRows,
  filterResources,
  modelFilters,
  resourceLabels,
  resourceStart,
} from '@/features/cloud/utils/resource-list';

const environment: Environment = {
  id: 'id',
  name: 'Example',
  description: '',
  createdAt: '',
  updatedAt: '',
  extensions: ['https://github.com/Author/ComfyUI-Example.git'],
  models: [
    {
      url: 'https://civitai.com/api/download/models/12?fileId=1',
      type: 'checkpoints',
      label: 'Night scene · v2',
      filename: 'wan_high.safetensors',
    },
    { url: 'https://huggingface.co/a/b/resolve/main/vae/wan.safetensors', type: 'vae' },
    { url: 'https://assets.test/clean.safetensors', type: 'vae' },
  ],
  workflows: [{ name: 'Portrait', data: { '9': { id: '9', class_type: 'Example', _meta: undefined, inputs: {} } } }],
};

test('model search includes real filenames under labels, folder, host and type, combined with the active filter', () => {
  const rows = resourceRows(environment, 'models');
  expect(filterResources(rows, ' WAN_HIGH ', 'all')).toEqual([rows[0]]);
  expect(filterResources(rows, 'night', 'vae')).toEqual([]);
  expect(filterResources(rows, 'Hugging Face', 'vae')).toEqual([rows[1]]);
  expect(filterResources(rows, 'vae', 'all')).toEqual(rows.slice(1));
  expect(filterResources(rows, '', 'all')).toEqual(rows);
  expect(modelFilters(environment.models)).toEqual([
    { value: 'all', label: 'All' },
    { value: 'checkpoints', label: 'Checkpoint' },
    { value: 'vae', label: 'VAE' },
  ]);
});

test('extension rows preserve authors and workflow rows show actual node counts', () => {
  const extensions = resourceRows(environment, 'extensions');
  expect(filterResources(extensions, 'author', 'all')[0]).toMatchObject({
    name: 'ComfyUI-Example',
    detail: 'github.com/Author/ComfyUI-Example',
  });
  expect(resourceRows(environment, 'workflows')[0]).toMatchObject({ name: 'Portrait', detail: '1 node' });
});

test('a workflow opens the exact model, carries the missing filename, or asks the user to disambiguate folders', () => {
  const file = 'wan_high.safetensors';
  expect(resourceStart(resourceRows(environment, 'models'), 'models', { file })).toEqual({
    query: '',
    selected: resourceRows(environment, 'models')[0],
    add: null,
  });
  expect(resourceStart(resourceRows(environment, 'models'), 'models', { file: 'missing.sft' })).toEqual({
    query: '',
    selected: null,
    add: 'missing.sft',
  });
  const both = {
    ...environment,
    models: [...environment.models, { url: 'https://other.test/' + file, type: 'text_encoders' }],
  };
  expect(resourceStart(resourceRows(both, 'models'), 'models', { file })).toEqual({
    query: file,
    selected: null,
    add: null,
  });
  expect(resourceStart(resourceRows(environment, 'workflows'), 'workflows', { open: 'Portrait' })).toEqual({
    query: '',
    selected: resourceRows(environment, 'workflows')[0],
    add: null,
  });
});

test('legacy links stay out of list keys and searches but their filenames and repositories stay findable', () => {
  const privateEnvironment = {
    ...environment,
    models: [
      {
        type: 'vae',
        url: 'https://user:marked-secret@example.test/sample.sft',
        pageUrl: 'https://example.test/?token=marked-secret',
      },
      { type: 'vae', url: 'https://example.test/sample.sft?token=marked-secret' },
    ],
    extensions: ['https://github.com/Studio/Nodes?apiKey=marked-secret', 'https://github.com/Studio/Nodes'],
  };
  for (const resource of ['models', 'extensions'] as const) {
    const rows = resourceRows(privateEnvironment, resource);
    expect(new Set(rows.map((row) => row.key))).toHaveProperty('size', 2);
    expect(filterResources(rows, 'marked-secret', 'all')).toHaveLength(0);
    expect(filterResources(rows, resource === 'models' ? 'sample.sft' : 'Studio/Nodes', 'all')).toHaveLength(2);
    for (const { key, name, detail, searchable } of rows)
      expect([key, name, detail, searchable].join(' ')).not.toContain('marked-secret');
  }
});

test('shared download links and workflow names never choose the wrong row from navigation', () => {
  const shared = {
    ...environment,
    models: [
      { ...environment.models[0], filename: 'first.sft' },
      { ...environment.models[0], filename: 'second.sft' },
    ],
    workflows: [environment.workflows[0], { ...environment.workflows[0] }],
  };
  const models = resourceRows(shared, 'models');
  expect(resourceStart(models, 'models', { file: 'second.sft' }).selected?.model).toBe(shared.models[1]);
  const workflows = resourceRows(shared, 'workflows');
  expect(workflows[0].key).not.toBe(workflows[1].key);
  expect(resourceLabels(workflows).map(({ label }) => label)).toEqual(['Portrait (1 node)', 'Portrait (1 node) #2']);
  expect(resourceStart(workflows, 'workflows', { open: 'Portrait' })).toEqual({
    query: 'Portrait',
    selected: null,
    add: null,
  });
});
