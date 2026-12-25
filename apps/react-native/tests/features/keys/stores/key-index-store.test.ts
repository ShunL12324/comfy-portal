import AsyncStorage from '@react-native-async-storage/async-storage';
import { useKeyIndexStore, listedServerTokens, rejectedServiceKeyCount } from '@/features/keys/stores/key-index-store';

beforeEach(() => useKeyIndexStore.setState({ entries: {}, ready: false, unreadable: false }));

test('a new key starts Untested; a check records the verdict and the account', () => {
  const index = useKeyIndexStore.getState();
  index.put('vast', { lastFour: '7f3a' });
  expect(useKeyIndexStore.getState().entries.vast).toMatchObject({
    kind: 'service',
    state: 'untested',
    lastFour: '7f3a',
  });
  index.record('vast', { state: 'valid', account: 'you@example.com', credit: 22.05 });
  expect(useKeyIndexStore.getState().entries.vast).toMatchObject({
    state: 'valid',
    account: 'you@example.com',
    credit: 22.05,
  });
});

test('an unreachable service is not a verdict: a checked key keeps its state, with the note', () => {
  const index = useKeyIndexStore.getState();
  index.put('runpod', {});
  index.record('runpod', { state: 'valid', credit: 4 });
  const checkedAt = useKeyIndexStore.getState().entries.runpod!.checkedAt;
  index.record('runpod', { state: 'untested', detail: 'Couldn’t reach RunPod.' });
  expect(useKeyIndexStore.getState().entries.runpod).toMatchObject({
    state: 'valid',
    detail: 'Couldn’t reach RunPod.',
    checkedAt,
    credit: 4,
  });
});

test('a refusal in use marks the key Rejected; a key that is not set stays not set', () => {
  const index = useKeyIndexStore.getState();
  index.put('hf', {});
  index.markRejected('hf', 'Hugging Face answered 401');
  index.markRejected('civitai', 'Civitai answered 401');
  const { entries } = useKeyIndexStore.getState();
  expect(entries.hf).toMatchObject({ state: 'rejected', detail: 'Hugging Face answered 401' });
  expect(entries.civitai).toBeUndefined();
});

test('the saved index holds metadata only, never a session flag', async () => {
  useKeyIndexStore
    .getState()
    .put('var.NANOGPT_API_KEY', { name: 'NANOGPT_API_KEY', sendToLaunch: true, lastFour: '0d2c' });
  useKeyIndexStore.getState().setSession({ ready: true });
  await new Promise((resolve) => setTimeout(resolve, 0));
  const saved = JSON.parse((await AsyncStorage.getItem('key-index'))!);
  expect(Object.keys(saved.state)).toEqual(['entries']);
  expect(saved.state.entries['var.NANOGPT_API_KEY']).toMatchObject({ kind: 'variable', name: 'NANOGPT_API_KEY' });
});

test('Settings lists and counts only the token slot currently bound to each connection', () => {
  const index = useKeyIndexStore.getState();
  index.put('server.one', { state: 'rejected' });
  index.put('server.one.slot.old', { state: 'rejected' });
  index.put('server.one.slot.current', { state: 'valid' });
  index.put('server.two', { state: 'rejected' });
  index.put('server.removed', { state: 'rejected' });
  index.put('ai.openai', { state: 'rejected' });
  index.put('var.LEGACY', { state: 'rejected' });
  index.put('hf', { state: 'rejected' });
  index.put('runpod', { state: 'valid', credit: 12.34 });
  const servers = [
    { id: 'one', name: 'Studio', tokenSlot: 'current' },
    { id: 'two', name: 'Studio' },
  ];
  const entries = useKeyIndexStore.getState().entries;
  expect(listedServerTokens(entries, servers)).toEqual([
    { id: 'server.one.slot.current', name: 'Studio' },
    { id: 'server.two', name: 'Studio' },
  ]);
  expect(rejectedServiceKeyCount(entries, servers)).toBe(2);
  expect(rejectedServiceKeyCount(entries, [{ id: 'one', name: 'New', tokenSlot: 'empty' }])).toBe(1);
  expect(entries['server.one']?.state).toBe('rejected');
  expect(entries.runpod?.credit).toBe(12.34);
});
