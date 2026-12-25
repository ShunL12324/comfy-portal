import AsyncStorage from '@react-native-async-storage/async-storage';
import { useChatRead } from '@/features/ai-assistant/stores/chat-storage';
import { useAgentConversationStore } from '@/features/ai-assistant/stores/agent-conversation-store';
import { retryConversationRead } from '@/features/ai-assistant/stores/use-conversation-read';
import { useChatSessionStore } from '@/features/ai-assistant/stores/chat-session-store';
import { useChatInboxStore } from '@/features/ai-assistant/stores/chat-inbox-store';

jest.mock('@/features/ai-assistant/attachments', () => ({ deleteAttachments: jest.fn() }));
jest.mock('@/features/ai-assistant/chat-runtime', () => ({ disposeChatRuntime: jest.fn() }));
jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn(async () => null),
  setItem: jest.fn(async () => {}),
}));

const stores = { sessions: useChatSessionStore, inbox: useChatInboxStore, currentId: useAgentConversationStore };
const chat = 'chat-sessions-storage';
const key = 'agent:conv-1';
const transcript = { messages: [{ id: 'm', role: 'user', parts: [{ type: 'text', text: 'Qwen' }] }], lastUpdated: 55 };
const notes = [{ id: 'n', text: 'Add details', mode: 'steer' }];
let disk: Record<string, string>;
const ready = () => Object.values(useChatRead.getState()).every((value) => value === 'ready');
const reload = () => Promise.all(Object.values(stores).map((store) => store.persist.rehydrate()));
const get = jest.mocked(AsyncStorage.getItem),
  set = jest.mocked(AsyncStorage.setItem);
beforeEach(async () => {
  disk = {
    [chat]: JSON.stringify({ state: { sessions: { [key]: transcript } }, version: 1 }),
    'chat-inbox-storage': JSON.stringify({ state: { inbox: { [key]: notes } }, version: 0 }),
    'agent-conversation-storage': JSON.stringify({ state: { currentId: 'conv-1' }, version: 0 }),
  };
  get.mockImplementation(async (name) => disk[name] ?? null);
  set.mockImplementation(async (name, value) => {
    disk[name] = value;
  });
  await reload();
  jest.clearAllMocks();
});
test.each(['sessions', 'inbox', 'currentId'] as const)(
  'a failed %s read protects the file until one successful retry',
  async (part) => {
    const before = { ...disk };
    const store = stores[part];
    get.mockRejectedValueOnce(new Error('read failed'));
    await store.persist.rehydrate();
    expect(useChatRead.getState()[part]).toBe('failed');
    if (part === 'currentId') stores.currentId.getState().open('new');
    if (part === 'inbox') stores.inbox.getState().clear(key);
    if (part === 'sessions') stores.sessions.getState().clearSession('agent', 'conv-1');
    expect(set).not.toHaveBeenCalled();
    expect(disk).toEqual(before);
    get.mockClear();
    const after = new Promise<void>((resolve) => {
      const done = store.persist.onFinishHydration(() => {
        done();
        resolve();
      });
    });
    retryConversationRead();
    retryConversationRead();
    await after;
    expect(get).toHaveBeenCalledTimes(1);
    expect(ready()).toBe(true);
    expect(stores.sessions.getState().sessions[key]).toEqual(transcript);
    expect(stores.inbox.getState().inbox[key]).toEqual(notes);
    expect(stores.currentId.getState().currentId).toBe('conv-1');
    expect(set).not.toHaveBeenCalled();
  },
);
test.each([
  '{',
  JSON.stringify({ state: { sessions: {} }, version: 2 }),
  JSON.stringify({ state: { sessions: { broken: { messages: null } } }, version: 1 }),
])('invalid data stays on disk until a valid read: %s', async (contents) => {
  disk[chat] = contents;
  await stores.sessions.persist.rehydrate();
  expect(useChatRead.getState().sessions).toBe('failed');
  stores.sessions.getState().clearSession('agent', 'conv-1');
  expect(disk[chat]).toBe(contents);
  expect(set).not.toHaveBeenCalled();
});
test('the original UI text migrates only once without importing model history, errors or stale proposals', async () => {
  const original = JSON.stringify({
    state: {
      sessions: {
        [key]: {
          lastUpdated: 55,
          chatHistory: ['private model trace'],
          messages: [
            { id: 'm', role: 'user', content: 'Qwen' },
            { id: 'a', role: 'assistant', content: 'A reply', changes: [{ old: 'old suggestion' }] },
            { id: 'e', role: 'assistant', isConfigError: true, content: 'fake provider error' },
          ],
        },
      },
    },
    version: 0,
  });
  disk[chat] = original;
  set.mockRejectedValueOnce(new Error('disk busy'));
  await stores.sessions.persist.rehydrate();
  expect(useChatRead.getState().sessions).toBe('failed');
  expect(disk[chat]).toBe(original);
  await stores.sessions.persist.rehydrate();
  await reload();
  expect(set).toHaveBeenCalledTimes(2);
  expect(ready()).toBe(true);
  expect(JSON.parse(disk[chat]).version).toBe(1);
  expect(stores.sessions.getState().sessions[key].messages.map((m) => m.parts[0])).toEqual([
    { type: 'text', text: 'Qwen' },
    { type: 'text', text: 'A reply' },
    { type: 'text', text: 'Check your AI settings.' },
  ]);
  expect(disk[chat]).not.toMatch(/private model trace|chatHistory|old suggestion|fake provider error/);
});
