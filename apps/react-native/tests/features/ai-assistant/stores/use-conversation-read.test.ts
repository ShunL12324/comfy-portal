import { act, create, type ReactTestRenderer } from 'react-test-renderer';

// Like Metro inlineRequires, defer each real Zustand module until its export is first accessed.
// Importing these stores at test setup would start their reads and hide a cold-start deadlock.
jest.mock('@/features/ai-assistant/stores/chat-session-store', () => ({
  get useChatSessionStore() {
    return jest.requireActual('@/features/ai-assistant/stores/chat-session-store').useChatSessionStore;
  },
}));
jest.mock('@/features/ai-assistant/stores/chat-inbox-store', () => ({
  get useChatInboxStore() {
    return jest.requireActual('@/features/ai-assistant/stores/chat-inbox-store').useChatInboxStore;
  },
}));
jest.mock('@/features/ai-assistant/stores/agent-conversation-store', () => ({
  get useAgentConversationStore() {
    return jest.requireActual('@/features/ai-assistant/stores/agent-conversation-store').useAgentConversationStore;
  },
}));
jest.mock('@/features/ai-assistant/attachments', () => ({}));
jest.mock('@/features/ai-assistant/chat-runtime', () => ({}));
jest.mock('@/utils/uuid', () => ({}));

const react = jest.requireActual<typeof import('react')>('react');
const sessions = 'chat-sessions-storage';
const inbox = 'chat-inbox-storage';
const selected = 'agent-conversation-storage';
const key = 'agent:conv-1';
const history = { lastUpdated: 12, messages: [{ id: 'q', role: 'user', parts: [{ type: 'text', text: 'Qwen' }] }] };
const notes = [{ id: 'n', text: 'More details', mode: 'steer' }];
const saved: Record<string, string> = {
  [selected]: JSON.stringify({ state: { currentId: 'conv-1' }, version: 0 }),
  [sessions]: JSON.stringify({ state: { sessions: { [key]: history } }, version: 1 }),
  [inbox]: JSON.stringify({ state: { inbox: { [key]: notes } }, version: 0 }),
};
let tree: ReactTestRenderer;

function coldStart(disk: Record<string, string> = {}) {
  jest.resetModules();
  jest.doMock('react', () => react);
  const getItem = jest.fn(async (name: string): Promise<string | null> => disk[name] ?? null);
  const setItem = jest.fn(async (name: string, value: string) => {
    disk[name] = value;
  });
  jest.doMock('@react-native-async-storage/async-storage', () => ({ getItem, setItem }));
  const { useConversationRead, retryConversationRead } = jest.requireActual<
    typeof import('@/features/ai-assistant/stores/use-conversation-read')
  >('@/features/ai-assistant/stores/use-conversation-read');
  function Entry({ workflow }: { workflow: boolean }) {
    return useConversationRead(workflow);
  }
  const open = async (workflow = false) => {
    await act(async () => {
      tree = create(react.createElement(Entry, { workflow }));
    });
    return tree.toJSON();
  };
  expect(getItem).not.toHaveBeenCalled();
  return {
    open,
    getItem,
    setItem,
    retryConversationRead,
    reads: () => getItem.mock.calls.map(([name]) => name).sort(),
  };
}

afterEach(() => act(() => tree?.unmount()));

test('a first visit with no saved chat starts each store once, including across remounts', async () => {
  const { open, reads, setItem } = coldStart();
  expect(await open()).toBe('ready');
  act(() => tree.unmount());
  expect(await open()).toBe('ready');
  expect(reads()).toEqual([sessions, inbox, selected].sort());
  expect(setItem).not.toHaveBeenCalled();
});

test('opening Run first needs only messages and notes, then the full assistant resolves its saved selection', async () => {
  const { open, reads, setItem } = coldStart({ ...saved });
  expect(await open(true)).toBe('ready');
  expect(reads()).toEqual([sessions, inbox].sort());
  act(() => tree.unmount());
  expect(await open()).toBe('ready');
  expect(reads()).toEqual([sessions, inbox, selected].sort());
  const selection = jest.requireActual(
    '@/features/ai-assistant/stores/agent-conversation-store',
  ).useAgentConversationStore;
  const transcripts = jest.requireActual('@/features/ai-assistant/stores/chat-session-store').useChatSessionStore;
  const pending = jest.requireActual('@/features/ai-assistant/stores/chat-inbox-store').useChatInboxStore;
  expect(selection.getState().currentId).toBe('conv-1');
  expect(transcripts.getState().sessions[key]).toEqual(history);
  expect(pending.getState().inbox[key]).toEqual(notes);
  expect(setItem).not.toHaveBeenCalled();
});

test('a late inbox read keeps the gate closed without another read on remount', async () => {
  const { open, getItem, reads, setItem } = coldStart({ ...saved });
  let release!: () => void;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  getItem.mockImplementation(async (name) => {
    if (name === inbox) await wait;
    return saved[name];
  });
  expect(await open()).toBe('reading');
  act(() => tree.unmount());
  expect(await open()).toBe('reading');
  await act(async () => release());
  expect(tree.toJSON()).toBe('ready');
  expect(reads()).toEqual([sessions, inbox, selected].sort());
  expect(setItem).not.toHaveBeenCalled();
});

test.each([
  [sessions, false],
  [inbox, true],
  [selected, false],
] as const)('a cold %s failure protects existing data and retries that read only', async (part, workflow) => {
  const disk = { ...saved };
  const { open, getItem, setItem, reads, retryConversationRead } = coldStart(disk);
  let denied = true;
  getItem.mockImplementation(async (name) => {
    if (denied && name === part) throw new Error('read failed');
    return disk[name];
  });
  const keys = workflow ? [sessions, inbox] : [sessions, inbox, selected];
  expect(await open(workflow)).toBe('failed');
  act(() => tree.unmount());
  if (part === selected) {
    expect(await open(true)).toBe('ready');
    act(() => tree.unmount());
  }
  // A second mount must neither retry a failed read implicitly nor reset a good one.
  expect(await open(workflow)).toBe('failed');
  expect(reads()).toEqual([...keys].sort());
  denied = false;
  await act(async () => {
    retryConversationRead(workflow);
    retryConversationRead(workflow);
  });
  expect(tree.toJSON()).toBe('ready');
  expect(reads()).toEqual([...keys, part].sort());
  expect(setItem).not.toHaveBeenCalled();
  expect(disk).toEqual(saved);
});
