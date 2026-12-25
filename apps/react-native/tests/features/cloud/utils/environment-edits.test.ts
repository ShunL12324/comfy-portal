import { addExtension, putModel } from '@/features/cloud/utils/environment-edits';

const first = { url: 'https://example.com/a.safetensors', type: 'vae' };
const second = { url: 'https://example.com/b.safetensors', type: 'loras' };

test('a changed source updates the record in place and keeps other folders independent', () => {
  const next = { url: 'https://mirror.example.com/a.safetensors', type: first.type };
  const result = putModel([first, second], next);
  expect(result).toEqual({ models: [next, second], replaced: true, previous: first });
  expect(result.models[1]).toBe(second);
  const separate = { ...next, type: 'loras' };
  expect(putModel([first], separate)).toEqual({ models: [first, separate], replaced: false });
});

test('the same link with a corrected folder updates the original', () => {
  const moved = { ...first, type: 'checkpoints' };
  expect(putModel([first], moved)).toEqual({ models: [moved], replaced: true, previous: first });
});

test('GitHub repo aliases are one extension', () => {
  const repo = 'https://github.com/Example/Video';
  const extensions = [repo];
  const result = addExtension(extensions, 'https://github.com/example/video.git/');
  expect(result.added).toBe(false);
  expect(result.extensions).toBe(extensions);
  expect(addExtension([], repo + '.git/').extensions).toEqual([repo]);
});

test.each([false, true])(
  'a folder move onto a different source is rejected in either order (reversed %s)',
  (reverse) => {
    const occupied = { url: 'https://mirror.example.com/a.safetensors', type: 'loras' };
    const models = reverse ? [occupied, first] : [first, occupied];
    const original = JSON.stringify(models);
    expect(() => putModel(models, { ...first, type: 'loras' })).toThrow(/multiple entries/);
    expect(JSON.stringify(models)).toBe(original);
  },
);
