import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { CommonActions, StackRouter } from 'expo-router/react-navigation';
import { redirectSystemPath } from '@/app/+native-intent';
import { incomingFile, closeFile } from '@/features/quick-action/services/incoming-file';
import { consumeSharedImage } from '@/features/quick-action/services/shared-image';
import { useSharedImage } from '@/features/quick-action/hooks/use-shared-image';
import { runStorageMigrations } from '@/services/storage-migration';
import { showToast } from '@/utils/toast';

function mockHydratable<T>(state: () => T) {
  let ready = false;
  const watchers = new Set<() => void>();
  return {
    getState: state,
    persist: {
      hasHydrated: () => ready,
      onHydrate: () => () => undefined,
      onFinishHydration: (notify: () => void) => {
        watchers.add(notify);
        return () => watchers.delete(notify);
      },
    },
    restore(value: boolean) {
      ready = value;
      watchers.forEach((notify) => notify());
    },
  };
}

jest.mock('@/features/quick-action/stores/quick-action-store', () => ({
  useQuickActionStore: mockHydratable(() => ({ actions: mockActions })),
}));
jest.mock('@/features/server/stores/server-store', () => ({
  useServersStore: mockHydratable(() => ({ servers: mockServers })),
}));
jest.mock('@/features/workflow/stores/workflow-store', () => ({
  useWorkflowStore: mockHydratable(() => ({ workflow: mockWorkflows })),
}));
jest.mock('@/features/keys/stores/key-index-store', () => ({ useKeysReady: () => mockKeys }));
jest.mock('@/hooks/use-incoming-share', () => ({ useIncomingShare: () => mockShare }));
jest.mock('@/services/storage-migration', () => ({ runStorageMigrations: jest.fn(async () => undefined) }));
jest.mock('@/utils/toast', () => ({ showToast: { error: jest.fn() } }));
let mockId = 0;
jest.mock('@/utils/uuid', () => ({ generateUUID: () => 'handoff-' + ++mockId }));
jest.mock('expo-router', () => ({ useNavigationContainerRef: () => mockNavigation }));

const stores = [
  jest.requireMock('@/features/quick-action/stores/quick-action-store').useQuickActionStore,
  jest.requireMock('@/features/server/stores/server-store').useServersStore,
  jest.requireMock('@/features/workflow/stores/workflow-store').useWorkflowStore,
] as { restore: (value: boolean) => void }[];
const target = { id: 'shortcut', serverId: 'A', workflowId: 'first', targetNodeId: '52' };
const uri = 'file:///shared/picture%20with%25%20sign.png';
const mockShare = {
  resolvedSharedPayloads: [{ contentType: 'image', contentUri: uri }],
  clearSharedPayloads: jest.fn(),
  isResolving: false,
};
let mockKeys = true;
let mockMounted = true;
let mockActions = [target];
let mockServers = [{ id: 'A' }, { id: 'B' }];
let mockWorkflows = [
  { id: 'first', serverId: 'A', data: { '52': { id: '52', class_type: 'LoadImage', inputs: { image: '' } } } },
];
let mockNotifyReady: () => void;
const mockNavigation = {
  addListener: (_event: string, cb: () => void) => {
    mockNotifyReady = cb;
    return () => undefined;
  },
  isReady: () => mockMounted,
  dispatch: jest.fn<void, [ReturnType<typeof CommonActions.reset>]>(),
};

let renderer: ReactTestRenderer;
function Root({ ready }: { ready: boolean }) {
  useSharedImage(ready);
  return null;
}
const render = (ready = true) => {
  act(() => {
    renderer = create(createElement(Root, { ready }));
  });
};
const refresh = (ready = true) => act(() => renderer.update(createElement(Root, { ready })));
const restore = () => act(() => stores.forEach((store) => store.restore(true)));

beforeEach(() => {
  jest.clearAllMocks();
  mockKeys = true;
  mockMounted = true;
  mockActions = [target];
  mockServers = [{ id: 'A' }, { id: 'B' }];
  mockWorkflows = [
    { id: 'first', serverId: 'A', data: { '52': { id: '52', class_type: 'LoadImage', inputs: { image: '' } } } },
  ];
  stores.forEach((store) => store.restore(false));
  mockShare.resolvedSharedPayloads = [{ contentType: 'image', contentUri: uri }];
  mockShare.isResolving = false;
});
afterEach(() => {
  if (renderer) act(() => renderer.unmount());
  const file = incomingFile();
  if (file) closeFile(file);
});

test.each([0, 1, 2])('waits for store %i and consumes a shared image once across renders', (last) => {
  render();
  act(() =>
    stores.forEach((store, index) => {
      if (index !== last) store.restore(true);
    }),
  );
  expect(mockShare.clearSharedPayloads).not.toHaveBeenCalled();
  expect(showToast.error).not.toHaveBeenCalled();
  expect(mockNavigation.dispatch).not.toHaveBeenCalled();
  act(() => stores[last].restore(true));
  refresh(false);
  refresh();
  restore();
  expect(mockShare.clearSharedPayloads).toHaveBeenCalledTimes(1);
  expect(mockNavigation.dispatch).toHaveBeenCalledTimes(1);
  expect(showToast.error).not.toHaveBeenCalled();
});

test('waits for fonts or fallback, credentials, navigator and image resolution', () => {
  mockKeys = false;
  mockMounted = false;
  mockShare.isResolving = true;
  restore();
  render(false);
  mockShare.isResolving = false;
  refresh(false);
  mockKeys = true;
  refresh(false);
  act(() => {
    mockMounted = true;
    mockNotifyReady();
  });
  expect(mockNavigation.dispatch).not.toHaveBeenCalled();
  expect(mockShare.clearSharedPayloads).not.toHaveBeenCalled();
  refresh();
  expect(mockNavigation.dispatch).toHaveBeenCalledTimes(1);
});

const config = (...routeNames: string[]) => ({ routeNames, routeParamList: {}, routeGetIdList: {} });

test('real routers accept repeated shares as Run → target server workflows → Studio, without stacking duplicate routes', () => {
  restore();
  render();
  mockShare.resolvedSharedPayloads = [{ contentType: 'image', contentUri: uri }];
  refresh();
  expect(mockNavigation.dispatch).toHaveBeenCalledTimes(2);
  const stack = StackRouter({});
  const app = config('index', 'workflow/[serverId]', 'settings', 'servers', 'gallery', 'explore');
  const workflows = config('index', 'run/[workflowId]', 'run/history');
  let state = stack.getInitialState(app);
  const handoffs: string[] = [];
  for (const [action] of mockNavigation.dispatch.mock.calls) {
    // A child stack must pass this reset up to the app's stack.
    expect(stack.getStateForAction(stack.getInitialState(workflows), action, workflows)).toBeNull();
    const next = stack.getStateForAction(state, action, app)!;
    state = stack.getRehydratedState(next, app);
    expect(state.routes.map((route) => route.name)).toEqual(['index', 'workflow/[serverId]']);
    const detail = stack.getRehydratedState(
      state.routes[1].state as Parameters<typeof stack.getRehydratedState>[0],
      workflows,
    );
    const run = detail.routes[detail.index];
    expect(run).toMatchObject({
      name: 'run/[workflowId]',
      params: { serverId: 'A', workflowId: 'first', targetNodeId: '52' },
    });
    expect(run.params).not.toHaveProperty('sharedImageUri');
    expect(JSON.stringify(action)).not.toContain('picture');
    handoffs.push((run.params as { sharedImageId: string }).sharedImageId);
    const back = stack.getRehydratedState(
      stack.getStateForAction(detail, CommonActions.goBack(), workflows)!,
      workflows,
    );
    expect(back.routes[back.index]).toMatchObject({ name: 'index', params: { serverId: 'A' } });
    const list = stack.getRehydratedState(stack.getStateForAction(state, CommonActions.goBack(), app)!, app);
    expect(list.routes[list.index].name).toBe('index');
    expect(list.routes[list.index].params).toBeUndefined();
  }
  expect(new Set(handoffs).size).toBe(2);
  expect(consumeSharedImage({ ...target, sharedImageId: handoffs[0] })).toBeUndefined();
  expect(consumeSharedImage({ ...target, sharedImageId: handoffs[1] })).toBe(uri);
});

test.each(['missing shortcut', 'missing server', 'missing workflow', 'wrong server'])(
  'does not send an image to a stale target: %s',
  async (problem) => {
    if (problem === 'missing shortcut') mockActions = [];
    if (problem === 'missing server') mockServers = [{ id: 'B' }];
    if (problem === 'missing workflow') mockWorkflows = [];
    if (problem === 'wrong server')
      mockWorkflows = [
        { id: 'first', serverId: 'B', data: { '52': { id: '52', class_type: 'LoadImage', inputs: { image: '' } } } },
      ];
    render();
    await act(async () => {
      stores.forEach((store) => store.restore(true));
    });
    expect(mockNavigation.dispatch).not.toHaveBeenCalled();
    expect(mockShare.clearSharedPayloads).toHaveBeenCalledTimes(1);
    expect(incomingFile()).toMatchObject({
      kind: 'image',
      uri,
      name: 'picture with% sign.png',
      stale: problem !== 'missing shortcut',
    });
    expect(showToast.error).not.toHaveBeenCalled();
  },
);

test('a late migration cannot open a different shortcut', async () => {
  let finish!: () => void;
  jest.mocked(runStorageMigrations).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = () => resolve({} as Awaited<ReturnType<typeof runStorageMigrations>>);
      }),
  );
  mockWorkflows = [];
  restore();
  render();
  expect(mockShare.clearSharedPayloads).not.toHaveBeenCalled();
  mockActions = [{ ...target, serverId: 'B' }];
  mockWorkflows = [
    { id: 'first', serverId: 'B', data: { '52': { id: '52', class_type: 'LoadImage', inputs: { image: '' } } } },
  ];
  await act(async () => finish());
  expect(mockNavigation.dispatch).not.toHaveBeenCalled();
  expect(mockShare.clearSharedPayloads).toHaveBeenCalledTimes(1);
});

test('unsupported files give a local explanation and only the native share callback skips URL navigation', () => {
  mockShare.resolvedSharedPayloads = [{ contentType: 'video', contentUri: 'file:///movie.mov' }];
  render();
  restore();
  expect(mockShare.clearSharedPayloads).toHaveBeenCalledTimes(1);
  expect(mockNavigation.dispatch).not.toHaveBeenCalled();
  expect(showToast.error).not.toHaveBeenCalled();
  expect(incomingFile()).toMatchObject({ kind: 'unsupported', uri: '', name: 'movie.mov' });
  for (const initial of [true, false]) {
    expect(redirectSystemPath({ path: 'comfyportal://expo-sharing', initial })).toBeNull();
    expect(redirectSystemPath({ path: 'comfyportal://workflow/A', initial })).toBe('comfyportal://workflow/A');
    expect(redirectSystemPath({ path: 'comfyportal://expo-sharing-other', initial })).toBe(
      'comfyportal://expo-sharing-other',
    );
  }
});
