import { keyAnswer, keyNeededLine, keysNeeded } from '@/features/keys/utils/key-needed';
import { keyRowMeta, keyTone, keyWord } from '@/features/keys/utils/key-status';
import type { KeyEntry } from '@/features/keys/stores/key-index-store';

test('the agent’s key-needed line round-trips through command output', () => {
  const line = keyNeededLine(['vast', 'runpod']);
  expect(line).toMatch(/^key needed: vast, runpod\./);
  const output = `portal: no cloud key set; ${line}\ncurl: note: HF_TOKEN is not set; ${keyNeededLine(['hf'])}\n`;
  expect(keysNeeded(output)).toEqual(['vast', 'runpod', 'hf']);
  expect(keysNeeded('key needed: nothing-we-know')).toEqual([]);
  expect(keyAnswer('RunPod', true)).toBe('RunPod key: added');
  expect(keyAnswer('RunPod', false)).toBe('RunPod key: declined');
});

test('a row says the state in words, then the facts that tell keys apart, never the value', () => {
  const now = new Date(2026, 9, 28, 16, 0);
  const entry: KeyEntry = {
    id: 'vast',
    kind: 'service',
    state: 'valid',
    lastFour: '7f3a',
    credit: 22.05,
    account: 'you@example.com',
    checkedAt: new Date(2026, 9, 28, 14, 0).getTime(),
    addedAt: 0,
  };
  expect(keyWord(entry)).toBe('Valid');
  expect(keyTone(entry)).toBe('ready');
  expect(keyRowMeta(entry, 'needed to rent Vast.ai GPUs', now)).toEqual([
    { value: '$22.05 credit' },
    { value: 'ends 7f3a' },
    'today',
  ]);
  // A form's row leaves the saved last four out (only Keys & tokens and the key sheet show it).
  expect(keyRowMeta(entry, 'needed to rent Vast.ai GPUs', now, { suffix: false })).toEqual([
    { value: '$22.05 credit' },
    'today',
  ]);
  expect(keyWord(undefined)).toBe('Not set');
  expect(keyTone(undefined)).toBe('offline');
  expect(keyRowMeta(undefined, 'needed to rent Vast.ai GPUs', now)).toEqual(['needed to rent Vast.ai GPUs']);
  expect(keyTone({ ...entry, state: 'rejected' })).toBe('failed');
  expect(keyTone({ ...entry, state: 'untested' })).toBe('queued');
});
