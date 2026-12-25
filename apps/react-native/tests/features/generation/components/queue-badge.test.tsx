import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { ServerQueueSheet } from '@/features/generation/components/queue-badge';
import { QueueList } from '@/features/generation/components/queue-list';
import type { Server } from '@/features/server/types';

const mockA: Server = {
  id: 's',
  host: 'a.invalid',
  port: 8188,
  useSSL: 'Never',
  name: 'A',
  token: 'fake-a',
  status: 'online',
};
const mockB: Server = { ...mockA, host: 'b.invalid', name: 'B', tokenSlot: 'place-b', token: 'fake-b' };
let mockActive: string | undefined;
let mockPortal = false;
let mockServer: Server | undefined;
const mockGetQueue = jest.fn();
const mockDelete = jest.fn();
const mockStop = jest.fn();
const mockSupport = jest.fn();
const mockActions = {
  getQueue: mockGetQueue,
  deleteQueueItems: mockDelete,
  cancel: mockStop,
  stopSupport: mockSupport,
  refreshQueueCount: jest.fn(),
};
const mockQueue = {
  queue_running: [[0, 'shared', {}, { client_id: 'comfy-portal-phone-1' }]],
  queue_pending: [[1, 'waiting', {}, { client_id: 'comfy-portal-phone-2' }]],
};
const mockMedia: unknown[] = [];
const mockJobs = [
  { serverId: 's', promptId: 'shared', workflowId: 'w1' },
  { serverId: 's', promptId: 'shared', workflowId: 'w2', destination: 'place-b' },
];

jest.mock('expo-router', () => ({
  useRouter: () => ({ push: jest.fn() }),
  useFocusEffect: () => {},
  useLocalSearchParams: () => ({ serverId: 's' }),
}));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
let mockIdentity: string;
let mockReady: Promise<void>;
jest.mock('@/store/install-id', () => ({
  getInstallId: () => mockIdentity,
  get installIdReady() {
    return mockReady;
  },
}));
jest.mock('@/features/generation/context/generation-context', () => ({
  GenerationProvider: 'Provider',
  useGenerationActions: () => mockActions,
  useGenerationStatus: () => {
    if (mockPortal) throw new Error('Missing GenerationProvider at portal host');
    return { status: mockActive ? 'generating' : 'idle', activePromptId: mockActive };
  },
  useGenerationProgress: (listen: boolean) => {
    if (mockPortal) throw new Error('Missing GenerationProvider at portal host');
    return { progress: listen ? { value: 3, max: 4 } : { value: 0, max: 0 } };
  },
  useGenerationQueue: () => ({ queueRemaining: 2 }),
}));
jest.mock('@/features/gallery/stores/media-store', () => ({
  useMediaStore: (select: any) => select({ assets: mockMedia }),
}));
jest.mock('@/features/generation/services/retry-download', () => ({ retryDownload: jest.fn() }));
jest.mock('@/utils/toast', () => ({ showToast: { info: jest.fn() } }));
jest.mock('@/features/generation/components/queue-row', () => ({
  QueueRow: ({ onAction, ...props }: any) => {
    const { createElement: h } = jest.requireActual('react');
    return h('Row', props, onAction ? h('Action', { onPress: onAction }) : null);
  },
}));
jest.mock('@/features/server/stores/server-store', () => {
  const getState = () => ({ servers: mockServer ? [mockServer] : [] });
  return { useServersStore: Object.assign((select: (s: unknown) => unknown) => select(getState()), { getState }) };
});
jest.mock('@/features/generation/stores/pending-jobs-store', () => ({
  usePendingJobsStore: (select: (s: unknown) => unknown) => select({ jobs: mockJobs }),
}));
jest.mock('@/features/workflow/stores/workflow-store', () => ({
  useWorkflowStore: (select: (s: unknown) => unknown) =>
    select({
      workflow: [
        { serverId: 's', id: 'w1', name: 'First job' },
        { serverId: 's', id: 'w2', name: 'Second job' },
      ],
    }),
}));
jest.mock('@/components/self-ui/adaptive-sheet-components', () => ({ AdaptiveScrollView: 'Scroll' }));
jest.mock('@/components/self-ui/empty-state', () => ({ EmptyState: 'Empty' }));
jest.mock('@/components/self-ui/confirm-dialog', () => ({ ConfirmDialog: 'Confirm' }));
jest.mock('@/components/self-ui/themed-bottom-sheet-modal', () => ({ ThemedBottomSheetModal: 'Sheet' }));
jest.mock('@/components/ui/design-system/glass', () => ({ GlassSurface: 'Surface' }));
jest.mock('@/components/ui/design-system/press-surface', () => ({ PressSurface: 'Press' }));
jest.mock('@/components/ui/design-system/primitives', () => ({
  useDesign: () => ({}),
  Action: 'Action',
  Copy: 'Copy',
}));
jest.mock('@/components/ui/design-system/notice', () => ({ Notice: 'Notice' }));
jest.mock('@/components/ui/design-system/overlays', () => ({ DestructiveAction: 'Bulk', SheetHeader: 'Header' }));
jest.mock('@/components/ui/design-system/sheet-content', () => ({
  ItemList: 'List',
  SheetLoading: 'Loading',
  ItemRow: ({ title, trailing }: { title: string; trailing: React.ReactNode }) =>
    jest.requireActual('react').createElement('Row', { title }, trailing),
}));
jest.mock('@/constants/icons', () => ({}));

let tree: ReactTestRenderer;
const props = (type: string) => tree.root.findByType(type as any).props;
const rows = () => tree.root.findAllByType('Row' as any);
async function render(server?: Server) {
  mockServer = server;
  await act(async () => {
    const ui = <ServerQueueSheet serverId="s" onClose={jest.fn()} />;
    if (tree) tree.update(ui);
    else tree = create(ui, { createNodeMock: () => ({ present: jest.fn() }) });
  });
}
function ask(index: number) {
  act(() =>
    rows()
      [index].findByType('Action' as any)
      .props.onPress(),
  );
  expect(props('Confirm').isOpen).toBe(true);
  return props('Confirm').onConfirm;
}
beforeEach(() => {
  jest.clearAllMocks();
  mockIdentity = 'phone';
  mockReady = Promise.resolve();
  mockGetQueue.mockReset().mockResolvedValue(mockQueue);
  mockSupport.mockResolvedValue({ ok: true });
  mockDelete.mockReset().mockResolvedValue(undefined);
});
afterEach(() => {
  act(() => tree?.unmount());
  tree = undefined!;
});

test.each([0, 1])(
  'a prior confirmation for queue row %i cannot cancel a replacement server’s matching prompt',
  async (index) => {
    await render(mockA);
    expect(rows()[0].props.title).toBe('First job');
    const old = ask(index);
    await render(mockB);
    expect(props('Confirm').isOpen).toBe(false);
    expect(rows()[0].props.title).toBe('Second job');
    await act(async () => old());
    expect(mockStop).not.toHaveBeenCalled();
    expect(mockDelete).not.toHaveBeenCalled();
    const current = ask(index);
    await act(async () => current());
    if (index === 0) expect(mockStop).toHaveBeenCalledWith('shared');
    else expect(mockDelete).toHaveBeenCalledWith(['waiting']);
  },
);

test('a rename keeps a confirmation valid, a replacement credential or a removed record invalidates it', async () => {
  await render(mockA);
  const valid = ask(0);
  await render({ ...mockA, name: 'My Studio' });
  await act(async () => valid());
  expect(mockStop).toHaveBeenCalledTimes(1);
  const old = ask(0);
  await render({ ...mockA, token: 'replacement' });
  await act(async () => old());
  const removed = ask(0);
  mockServer = undefined;
  await act(async () => removed());
  expect(mockStop).toHaveBeenCalledTimes(1);
});

test('bulk cancellation rechecks the connection before stopping a running job', async () => {
  await render(mockA);
  act(() => props('Bulk').onPress());
  mockDelete.mockImplementationOnce(async () => {
    mockServer = mockB;
  });
  await act(async () => props('Confirm').onConfirm());
  expect(mockDelete).toHaveBeenCalledWith(['waiting']);
  expect(mockStop).not.toHaveBeenCalled();
});

test.each(['reading', 'offline', 'stop support'])(
  'an open standalone sheet switches to the new server while the original one is %s',
  async (stage) => {
    let finish: (() => void) | undefined;
    if (stage === 'reading') {
      mockGetQueue.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = () => resolve({ queue_running: [], queue_pending: [] });
          }),
      );
    } else if (stage === 'offline') {
      mockGetQueue.mockRejectedValueOnce(new Error('offline'));
    } else {
      mockSupport.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = () => resolve({ ok: false, reason: 'This was the old server.' });
          }),
      );
    }
    await render(mockA);
    if (stage === 'offline') expect(props('Empty').action.props.children).toBe('Retry');
    else expect(finish).toBeDefined();
    await render(mockB);
    expect(mockGetQueue).toHaveBeenCalledTimes(2);
    expect(rows()[0].props.title).toBe('Second job');
    await act(async () => finish?.());
    expect(rows()[0].props.title).toBe('Second job');
    const current = ask(0);
    await act(async () => current());
    expect(mockStop).toHaveBeenCalledWith('shared');
  },
);

test('a failed queue read is retryable with a single explicit action', async () => {
  mockGetQueue.mockRejectedValueOnce(new Error('offline'));
  await render(mockA);
  expect(props('Empty').action.props.children).toBe('Retry');
  await act(async () => props('Empty').action.props.onPress());
  expect(mockGetQueue).toHaveBeenCalledTimes(2);
  expect(rows()).toHaveLength(2);
});

test('an unfinished cancellation on A never blocks B or clears B’s busy confirmation', async () => {
  const pending: (() => void)[] = [];
  mockDelete.mockImplementation(() => new Promise<void>((resolve) => pending.push(resolve)));
  await render(mockA);
  const first = ask(1);
  let a!: Promise<void>;
  await act(async () => {
    a = first();
  });
  await render(mockB);
  const second = ask(1);
  expect(props('Confirm').loading).toBe(false);
  let b!: Promise<void>;
  await act(async () => {
    b = second();
    void second();
  });
  expect(mockDelete).toHaveBeenCalledTimes(2);
  await act(async () => {
    pending[0]();
    await a;
  });
  expect(props('Confirm').loading).toBe(true);
  expect(props('Confirm').isOpen).toBe(true);
  await act(async () => {
    pending[1]();
    await b;
  });
  expect(props('Confirm').isOpen).toBe(false);
});

test('an early queue waits for ownership, then exposes one cancellation and three read-only jobs without refetching', async () => {
  let restore!: () => void;
  mockIdentity = 'provisional';
  mockReady = new Promise<void>((done) => {
    restore = done;
  });
  mockGetQueue.mockResolvedValue({
    queue_running: [[0, 'foreign-run', {}, { client_id: 'comfy-portal-another-1' }]],
    queue_pending: [
      [1, 'foreign-wait', {}, { client_id: 'comfy-portal-another-2' }],
      [2, 'provisional-wait', {}, { client_id: 'comfy-portal-provisional-3' }],
      [3, 'shared', {}, { client_id: 'comfy-portal-phone-4' }],
    ],
  });
  await render(mockA);
  expect(mockGetQueue).toHaveBeenCalledTimes(1);
  expect(rows()).toHaveLength(0);
  await act(async () => {
    mockIdentity = 'phone';
    restore();
  });
  expect(mockGetQueue).toHaveBeenCalledTimes(1);
  expect(rows().map((row) => row.props.title)).toEqual(['Other device', 'Other device', 'Other device', 'First job']);
  expect(rows().map((row) => row.findAllByType('Action' as any).length)).toEqual([0, 0, 0, 1]);
  expect(tree.root.findAllByType('Bulk' as any)).toHaveLength(0);
  const own = ask(3);
  await act(async () => own());
  expect(mockDelete).toHaveBeenCalledTimes(1);
  expect(mockDelete).toHaveBeenCalledWith(['shared']);
  expect(mockStop).not.toHaveBeenCalled();
  expect(mockSupport).not.toHaveBeenCalled();
});

test('a failed refresh locks every row and a retry restores current permissions', async () => {
  await render(mockA);
  mockGetQueue.mockRejectedValueOnce(new Error('offline'));
  await act(async () => props('Header').trailing.props.onPress());
  expect(rows()).toHaveLength(2);
  for (const row of rows()) {
    expect(row.props.locked).toBe(true);
    expect(row.props.onOpen).toBeUndefined();
    expect(row.findAllByType('Action' as any)).toHaveLength(0);
  }
  expect(tree.root.findAllByType('Bulk' as any)).toHaveLength(0);
  await act(async () => props('Notice').action.onPress());
  expect(rows()[0].props.locked).toBe(false);
  expect(rows()[0].findAllByType('Action' as any)).toHaveLength(1);
});
test('if a queued job starts before Remove, no request may hit it or a new sibling', async () => {
  await render(mockA);
  const remove = ask(1);
  mockGetQueue.mockResolvedValue({
    queue_running: [mockQueue.queue_pending[0]],
    queue_pending: [[1, 'new', {}, { client_id: 'comfy-portal-phone-A' }]],
  });
  await act(async () => remove());
  expect(mockStop).not.toHaveBeenCalled();
  expect(mockDelete).not.toHaveBeenCalled();
  expect(props('Notice').title).toContain('has started');
  expect(rows()[0].props.action).toBe('stop');
});
test('the ID of an owned job reused by a different client cannot be interrupted', async () => {
  await render(mockA);
  const stop = ask(0);
  mockGetQueue.mockResolvedValueOnce({
    queue_running: [[0, 'shared', {}, { client_id: 'comfy-portal-foreign-A' }]],
    queue_pending: [],
  });
  await act(async () => stop());
  expect(mockStop).not.toHaveBeenCalled();
  expect(mockDelete).not.toHaveBeenCalled();
});

test('the queue can render in a detached sheet host with progress only for the active job', async () => {
  mockActive = 'shared';
  let portal: ReactTestRenderer | undefined;
  try {
    await render(mockA);
    const list = tree.root.findByType(QueueList).props as React.ComponentProps<typeof QueueList>;
    mockPortal = true;
    act(() => {
      portal = create(<QueueList {...list} />);
    });
    const details = () => portal!.root.findAllByType('Row' as never).map((row) => row.props.detail);
    expect(details()).toEqual(['Generating · 75%', 'Queued · Position 2']);
    act(() => portal!.update(<QueueList {...list} stale />));
    expect(details()).toEqual(['Generating', 'Queued · Position 2']);
  } finally {
    act(() => portal?.unmount());
    mockPortal = false;
    mockActive = undefined;
  }
});

test('the portal never offers another download while a local receipt is still saving', async () => {
  const receipt = { serverId: 's', promptId: 'pending', workflowId: 'w1' };
  mockMedia.push({ id: 'one', ...receipt, kind: 'image', path: 'file:///one', metadata: { promptId: 'pending' } });
  mockJobs.push(receipt);
  let portal: ReactTestRenderer | undefined;
  try {
    await render(mockA);
    const list = tree.root.findByType(QueueList).props as React.ComponentProps<typeof QueueList>;
    mockPortal = true;
    act(() => {
      portal = create(<QueueList {...list} downloadingId="pending" />);
    });
    const row = () =>
      portal!.root.findAllByType('Row' as never).find((entry) => entry.props.promptId === 'pending')!.props;
    expect(row().action).toBeUndefined();
    expect(row().detail).toBe('Checking outputs');
    act(() => portal!.update(<QueueList {...list} />));
    expect(row().action).toBe('download');
    expect(row().detail).toBe('Incomplete');
  } finally {
    act(() => portal?.unmount());
    mockPortal = false;
    mockJobs.pop();
    mockMedia.pop();
  }
});
