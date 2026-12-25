import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { Dimensions } from 'react-native';
import RunWorkflowScreen from '@/app/workflow/[serverId]/run/[workflowId]';
import { openHistoricalRun } from '@/features/generation/components/history-target';
import { historyRuns, type HistoryRun } from '@/features/generation/utils/run-history';
import type { MediaAsset } from '@/features/gallery/stores/media-store';
import { GenerationAbortedError, PromptRejectedError } from '@/services/comfy-client';
import { getRunDraft, draftKey, editDraft } from '@/features/workflow/stores/run-draft';
import { useSeedModeStore } from '@/features/workflow/stores/seed-mode-store';
import type { Workflow } from '@/features/workflow/types';
import type { JobOutputListener } from '@/features/generation/services/job-recovery';

// Keep the route, trail, real generation provider, failure feedback and placeholder. Replace only
// the native controls, storage and remote boundary. No timers or server are needed for the race.
const mockNavigation = { isFocused: jest.fn(() => true) };
const mockRouter = { replace: jest.fn(), navigate: jest.fn(), push: jest.fn(), back: jest.fn(), canGoBack: () => true };
let mockRoute: { serverId?: string; workflowId?: string; ask?: string; reuseAssetId?: string } = {};
const mockGraph: Workflow = {
  '57': { id: '57', class_type: 'KSampler', _meta: undefined, inputs: { seed: 12, steps: 24, cfg: 6.5, denoise: 0.8 } },
  '12': { id: '12', class_type: 'RandomNoise', _meta: undefined, inputs: { noise_seed: 42 } },
};
const mockServer = { id: 's', name: 'Studio', status: 'online', host: 'studio.local' };
const mockServers = { servers: [mockServer], ensureModelsFresh: jest.fn(), refreshServer: jest.fn() };
const mockWorkflows = {
  bindings: [{ id: 'w', serverId: 's', assetId: 'original' }],
  assets: [{ id: 'original', name: 'Cabin' }],
  workflow: [{ id: 'w', serverId: 's', name: 'Highlands', data: mockGraph }],
  updateUsage: jest.fn(),
  updateNodeInputs: jest.fn(
    (workflowId: string, updates: readonly { nodeId: string; inputKey: string; value: number }[]) => {
      for (const { nodeId, inputKey, value } of updates)
        mockWorkflows.updateNodeInput(workflowId, nodeId, inputKey, value);
    },
  ),
  updateNodeInput: jest.fn((_workflowId: string, id: string, key: string, value: number) => {
    if (_workflowId !== 'w') {
      editDraft(_workflowId, [{ nodeId: id, inputKey: key, value }]);
      return;
    }
    const record = mockWorkflows.workflow[0];
    const node = record.data[id];
    record.data = { ...record.data, [id]: { ...node, inputs: { ...node.inputs, [key]: value } } };
  }),
};
const mockModel = {
  pins: ['57'],
  undo: { current: null, undo: jest.fn() },
  serverId: 's',
  get workflowId() {
    return mockRoute.reuseAssetId ? draftKey('s', 'w', mockRoute.reuseAssetId) : 'w';
  },
  get workflow() {
    if (mockRoute.reuseAssetId) return getRunDraft('s', 'w', mockRoute.reuseAssetId)!;
    return mockWorkflows.workflow[0].data;
  },
  titleOf: (id: string) => mockGraph[id as keyof typeof mockGraph]?.class_type,
  layerPath: [],
  goToLayer: jest.fn(),
  popLayer: jest.fn(),
};
const mockWatch = new Map<string, JobOutputListener>();
let mockId = 0;
const mockClient = {
  submitPrompt: jest.fn(),
  connect: jest.fn(async () => {}),
  getQueue: jest.fn(),
  ensureLive: jest.fn(async () => true),
  isConnected: () => true,
};
const mockPreview = jest.fn();
const mockSubscribe = jest.fn();
let mockIndexed: MediaAsset[] = [];

jest.mock('expo-router', () => ({
  useRouter: () => mockRouter,
  useNavigation: () => mockNavigation,
  useLocalSearchParams: () => ({ serverId: 's', workflowId: 'w', ...mockRoute }),
  useFocusEffect: jest.requireActual('react').useEffect,
  Stack: { Screen: 'Screen' },
}));
jest.mock('expo-router/react-navigation', () => ({ useIsFocused: () => true }));
jest.mock('@/features/server/stores/server-store', () => ({
  useServersStore: Object.assign((select: any) => select(mockServers), { getState: () => mockServers }),
}));
jest.mock('@/features/workflow/stores/workflow-store', () => ({
  useWorkflowStore: Object.assign((select: any) => select(mockWorkflows), { getState: () => mockWorkflows }),
}));
jest.mock('@/features/gallery/stores/media-store', () => ({
  getAssetWorkflow: async (asset: MediaAsset) => asset.metadata.workflow,
  useMediaStore: Object.assign((select: any) => select({ assets: mockIndexed }), {
    getState: () => ({ assets: mockIndexed }),
    subscribe: (listener: unknown) => {
      mockSubscribe(listener);
      return () => {};
    },
  }),
}));
jest.mock('@/features/ai-assistant/components/ai-chat-tab', () => ({ AIChatTab: 'Chat' }));
jest.mock('@/features/comfy-node/components/node-display/node-display-provider', () => ({
  NodeDisplayProvider: 'Display',
  useNodeDisplayModel: () => mockModel,
}));
jest.mock('@/features/comfy-node/components/node-display/run-node-editor', () => ({
  RunNodeEditor: (props: { id: string }) => {
    const { createElement } = jest.requireActual('react');
    const { NumericEditor } = jest.requireActual('./numeric-editor');
    return createElement('Editor', props, createElement(NumericEditor, { key: props.id, id: props.id }));
  },
  NodeHeading: 'NodeHeading',
}));
jest.mock('@/features/comfy-node/components/node-display/run-node-list', () => ({ RunNodeList: 'Nodes' }));
jest.mock('@/features/comfy-node/components/node-display/run-panel', () => ({
  RunPanel: (props: any) => {
    const h = jest.requireActual('react').createElement;
    return h(
      'Panel',
      props,
      props.heading,
      props.search,
      props.children,
      props.heading &&
        h('Apply', {
          testID: 'run-apply',
          onPress: () => {
            if (props.onApply()) props.onClose();
          },
        }),
    );
  },
}));
jest.mock('@/features/comfy-node/components/node-display/node-actions-menu', () => ({
  NodeActionsMenu: 'NodeActionsMenu',
}));
jest.mock('@/features/comfy-node/utils/prompt-draft', () => ({ flushPromptDrafts: jest.fn() }));
jest.mock('@/context/bottom-sheet-context', () => ({ BottomSheetProvider: 'BottomSheet' }));
jest.mock('@/hooks/use-device-layout', () => ({
  useDeviceLayout: () => ({ layout: 'compact', width: 390, height: 844, isLandscape: false }),
  usePageGutter: () => 21,
}));
jest.mock('@/features/generation/components/run-toolbar', () => ({
  RunToolbar: (props: unknown) => {
    const { createElement: h } = jest.requireActual('react');
    const { RunToolbar } = jest.requireActual('@/features/generation/components/run-toolbar');
    return h('Toolbar', props, h(RunToolbar, props));
  },
}));
jest.mock('@/features/workflow/components/workflow-print', () => ({ WorkflowPrint: 'Print' }));
jest.mock('@/features/workflow/components/workflow-actions', () => ({ WorkflowActions: 'Options' }));
jest.mock('@/features/workflow/stores/studio-store', () => ({ useStudioStore: { getState: () => ({ pinned: [] }) } }));
jest.mock('@/features/generation/components/queue-badge', () => ({ QueueBadge: 'QueueBadge' }));
jest.mock('@/components/ui/design-system/edge-fade', () => ({ EdgeFade: 'EdgeFade' }));
jest.mock('@/components/ui/design-system/undo-bar', () => ({ UndoBar: 'UndoBar' }));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('@/features/generation/components/media-preview', () => ({
  MediaPreview: (props: { visible?: boolean; onSelectionChange?: (id?: string) => void }) => {
    const { useGenerationStatus } = jest.requireActual('@/features/generation/context/generation-context');
    const { ResultPlaceholder, WaitingJob } = jest.requireActual(
      '@/features/generation/components/media-preview/result-placeholder',
    );
    const status = useGenerationStatus();
    const { useLayoutEffect } = jest.requireActual('react');
    const { visible, onSelectionChange } = props;
    useLayoutEffect(() => {
      if (!visible || !status.generatedMedia.length) onSelectionChange?.(undefined);
    }, [visible, status.generatedMedia.length, onSelectionChange]);
    mockPreview(status, props);
    if (props.visible === false) return null;
    const { createElement: h, Fragment } = jest.requireActual('react');
    return status.generatedMedia.length
      ? h(Fragment, null, h(WaitingJob), status.generatedMedia.join())
      : h(ResultPlaceholder, props);
  },
}));
jest.mock('@/features/generation/components/media-preview/result-overlays', () => ({ LostRunNotice: 'Lost' }));
// Exercise the actual progress header with the same provider as Results.
jest.mock('@/components/ui/design-system/press-surface', () => ({ PressSurface: 'Press' }));
jest.mock('@/components/ui/design-system/interaction-motion', () => ({
  useMotionReduced: () => true,
  ProgressTrack: 'Track',
}));
jest.mock('@/components/ui/design-system/motion', () => ({ fadeTransitions: () => ({}) }));
jest.mock('react-native-worklets', () => ({
  scheduleOnRN: (fn: (value: boolean) => void, value: boolean) => fn(value),
}));
jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { View: 'Animated' },
  Easing: { bezier: () => () => 0 },
  ReduceMotion: { Never: 'never' },
  useSharedValue: (value: number) =>
    jest.requireActual('react').useRef({
      get: () => value,
      set: (next: number) => {
        value = next;
      },
    }).current,
  useAnimatedStyle: (read: () => unknown) => ({ read }),
  withTiming: (to: number, _config: unknown, done?: (finished: boolean) => void) => {
    done?.(true);
    return to;
  },
}));
jest.mock('@/features/generation/stores/lost-runs-store', () => ({
  useLostRun: () => undefined,
  showLostRunsOnScreen: () => () => {},
  isLostRunOnScreen: () => true,
  useLostRunsStore: { getState: () => ({ clear: jest.fn() }) },
}));
const mockPending: any[] = [];
jest.mock('@/features/generation/stores/pending-jobs-store', () => ({
  pendingJobStorage: { flush: async () => {} },
  usePendingJobsStore: Object.assign((sel: any) => sel({ jobs: mockPending }), {
    getState: () => ({ jobs: mockPending, addJob: jest.fn(), replaceJobId: jest.fn(), removeJob: jest.fn() }),
  }),
}));
jest.mock('@/features/generation/services/job-recovery', () => ({
  getClient: () => mockClient,
  reconcileAll: async () => {},
  finalizeJob: async () => ['file:///a.png'],
  watchJobOutputs: (_server: string, id: string, callbacks: JobOutputListener) => {
    mockWatch.set(id, callbacks);
    return () => mockWatch.delete(id);
  },
}));
jest.mock('@/features/workflow/services/run-prompt', () => ({
  applyRandomSeeds: () => {},
  prepareRunPrompt: async (_server: string, _workflow: string, graph: unknown) => ({ prompt: graph, refusal: null }),
}));
jest.mock('@/utils/uuid', () => ({ generateUUID: () => 'local-' + ++mockId }));
jest.mock('@/utils/diagnostics', () => ({ diag: () => {} }));
jest.mock('@/utils/toast', () => ({ showToast: { error: () => {} } }));
jest.mock('@/store/install-id', () => ({ getInstallId: () => 'device' }));
jest.mock('@/components/layout/app-bar', () => ({
  AppBar: (props: any) =>
    jest
      .requireActual('react')
      .createElement('AppBar', props, props.titleElement, props.rightElement, props.bottomElement),
}));
jest.mock('@/components/self-ui/confirm-dialog', () => ({ ConfirmDialog: 'Confirm' }));
jest.mock('@/components/self-ui/empty-state', () => ({ EmptyState: 'Empty' }));
jest.mock('@/features/workflow/components/library-gate', () => ({ LibraryGate: 'Gate' }));
jest.mock('@/features/generation/components/run-create', () => ({
  RunCreate: (props: any) => jest.requireActual('react').createElement('Create', props, props.progress),
}));
jest.mock('@/features/gallery/components/media-viewer', () => ({ MediaViewer: 'Viewer' }));
jest.mock('@/features/generation/components/reuse-settings', () => ({ ReuseSettings: 'Parameters' }));
jest.mock('@/components/ui/design-system/glass', () => ({
  GlassScope: 'Glass',
  GlassGroup: 'Group',
  GlassSurface: 'Surface',
}));
jest.mock('@/components/ui/design-system/notice', () => ({ Notice: 'Notice' }));
jest.mock('@/components/common/selectors/bottom-sheet', () => ({ SearchableBottomSheet: 'Checkpoints' }));
jest.mock('@/components/common/selectors/model/use-model-options', () => ({
  useModelOptions: () => ({ options: [{ value: 'new', label: 'new' }] }),
}));
jest.mock('@/components/common/selectors/model/use-model-refresh', () => ({
  useModelRefresh: () => ({ current: () => true, refresh: jest.fn() }),
}));
jest.mock('@/components/ui/design-system/overlays', () => ({ Sheet: 'Sheet', SheetActions: 'SheetActions' }));
jest.mock('@/components/ui/design-system/primitives', () => ({
  Action: 'Action',
  Copy: 'Copy',
  Status: ({ label }: { label: string }) => jest.requireActual('react').createElement('Copy', null, label),
  Row: 'Row',
  useDesign: () => jest.requireActual('@/constants/design-tokens').designColors.light,
}));
jest.mock('@/components/ui/design-system/search-field', () => ({ SearchField: 'Search' }));
jest.mock('@/components/ui/design-system/sheet-content', () => ({ ItemList: 'Items', ItemRow: 'Item' }));
jest.mock('@/components/ui/icon', () => ({ Icon: 'Icon' }));
jest.mock('@/components/ui/rotating-spinner', () => ({ RotatingSpinner: 'Spinner' }));
jest.mock('@/constants/icons', () => ({
  X: 'X',
  Queue: 'Queue',
  ChevronDown: 'ChevronDown',
  Continue: 'Continue',
  Shutter: 'Shutter',
  MessageCircle: 'MessageCircle',
  Workflow: 'Workflow',
  History: 'History',
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((accept, fail) => {
    resolve = accept;
    reject = fail;
  });
  return { promise, resolve, reject };
}

let view: ReactTestRenderer;
const get = (name: string) => view.root.findByType(name as any).props;
const texts = () => view.root.findAllByType('Copy' as any).map((node) => [node.props.children].flat().join(''));
const button = (id: string) => view.root.findByProps({ testID: id }).props;
const preview = () => mockPreview.mock.calls.at(-1)?.[0];
const results = async () =>
  act(async () => {
    if (!get('Toolbar').results && !get('Toolbar').progressOnly) {
      const links = view.root.findAllByProps({ testID: 'run-menu-results' });
      (links.length ? links[0].props : button('run-menu-progress')).onPress();
    }
  });
const back = () =>
  act(() => {
    const overlay = view.root.findAllByType('Chat' as any)[0];
    if (overlay && !view.root.findAllByType('Toolbar' as any).length) overlay.props.onClose();
    else get('AppBar').onBack();
  });
const apply = () => act(() => button('run-apply').onPress());
const confirmEditor = () => view.root.findAllByType('Confirm' as never).find((x) => x.props.isOpen)!.props;
beforeEach(async () => {
  jest.requireActual('@/features/generation/stores/run-failure-store').dismissRunFailure('s', 'w');
  mockRoute = {};
  mockRouter.push.mockClear();
  mockRouter.replace.mockClear();
  mockId = 0;
  useSeedModeStore.setState({ modes: { w: { '57\nseed': false, '12\nnoise_seed': false } } });
  mockWorkflows.workflow[0].data = mockGraph;
  mockWorkflows.updateNodeInput.mockClear();
  mockWorkflows.updateNodeInputs.mockClear();
  mockIndexed = [];
  mockPreview.mockClear();
  mockClient.submitPrompt.mockReset();
  mockPending.length = 0;
  mockClient.getQueue.mockReset().mockResolvedValue({ queue_pending: [], queue_running: [] });
  mockNavigation.isFocused.mockReturnValue(true);
  mockRouter.back.mockClear();
  await act(async () => {
    view = create(<RunWorkflowScreen />);
  });
  act(() => button('run-browse-nodes').onPress());
});
afterEach(() => act(() => view.unmount()));

test.each([true, false])(
  'manual Results during POST and back before acceptance=%s keep the selected destination and the same job',
  async (leaveEarly) => {
    const accept = deferred<{ promptId: string; completion: Promise<void> }>();
    const end = deferred<void>();
    mockClient.submitPrompt.mockReturnValueOnce(accept.promise);
    act(() => get('Search').onChange('57'));
    await act(async () => {
      expect(get('Toolbar').onGenerate()).toBe(true);
      expect(get('Toolbar').onGenerate()).toBe(false);
    });
    expect(mockClient.submitPrompt).toHaveBeenCalledTimes(1);
    await results();
    expect(texts().filter((text) => text === 'Submitting')).toHaveLength(1);
    expect(view.root.findAllByProps({ testID: 'generate-button' })).toHaveLength(0);
    expect(button('run-open-queue').disabled).toBe(false);
    expect(texts()).not.toContain('Your results appear here');
    expect(preview().activeRunId).toBeUndefined();
    if (leaveEarly) back();
    await act(async () => {
      accept.resolve({ promptId: 'actual-A', completion: end.promise });
    });
    if (leaveEarly) {
      expect(get('Toolbar').results).toBe(false);
      expect(get('Search').value).toBe('57');
      await results();
    }
    expect(get('Toolbar').progressOnly).toBe(true);
    expect(texts()).toContain('Queued');
    expect(button('run-open-queue').disabled).toBe(false);
    expect(texts()).toContain('#actual-A');
    expect(texts()).not.toContain('Generating');
    expect(preview()).toMatchObject({ activeRunId: 'local-1', waitingPromptId: 'actual-A' });
    back();
    expect(get('Toolbar').results).toBe(false);
    expect(get('Search').value).toBe('57');
    expect(mockRouter.back).not.toHaveBeenCalled();
    act(() => mockClient.submitPrompt.mock.calls[0][2].onNodeStart('57'));
    await results();
    expect(texts()).toContain('Generating');
    expect(preview()).toMatchObject({ activeRunId: 'local-1', currentNodeId: '57' });
    act(() => mockWatch.get('actual-A')!.onResultsFound?.(1));
    expect(texts().filter((text) => text.includes('Saving'))).toEqual(['Saving']);
    expect(texts()).toContain('#actual-A');
    expect(button('run-status').accessibilityValue).toEqual({ text: '0%' });
    expect(view.root.findAllByProps({ testID: 'generate-button' })).toHaveLength(0);
    expect(preview()).toMatchObject({ resultsKey: 'actual-A', pendingResults: 1 });
    await act(async () => {
      mockWatch.get('actual-A')!.onSaved?.('file:///a.png');
      end.resolve();
    });
    expect(preview()).toMatchObject({ status: 'idle', resultsKey: 'actual-A', generatedMedia: ['file:///a.png'] });
  },
);

test('the task owns the only save verb and shows the actual file count as outputs arrive', async () => {
  back(); // Generate from the cover, which stays visible until the first saved file.
  const end = deferred<void>();
  mockClient.submitPrompt.mockResolvedValueOnce({ promptId: 'dbf9678d-123', completion: end.promise });
  await act(async () => {
    button('generate-button').onPress();
  });
  const events = mockClient.submitPrompt.mock.calls[0][2];
  const files = mockWatch.get('dbf9678d-123')!;
  const task = () => button('run-status');
  const saving = () => texts().filter((text) => text.includes('Saving'));
  act(() => {
    events.onNodeStart('57');
    events.onProgress(16, 20);
  });
  expect(texts()).toContain('80%');
  expect(task().accessibilityValue).toEqual({ text: '16 / 20 steps' });
  act(() => {
    files.onResultsFound?.(2);
    files.onDownloadProgress?.(50);
    events.onProgress(20, 20);
    events.onNodeStart('12');
  });
  expect(saving()).toEqual(['Saving']);
  expect(texts()).toEqual(expect.arrayContaining(['#dbf9678d', '0 of 2']));
  expect(texts().join(' ')).not.toMatch(/Generating|steps|KSampler|RandomNoise/);
  expect(get('Track')).toMatchObject({ phaseKey: 'local-1:saving', value: 0.5 });
  expect(task()).toMatchObject({
    accessibilityLabel: 'Saving, Job dbf9678d, open queue',
    accessibilityValue: { text: '50%' },
  });
  expect(button('generate-button')).toMatchObject({
    accessibilityLabel: 'Generate',
    accessibilityState: { disabled: true, busy: true },
    disabled: true,
  });
  expect(button('generate-button').onPress).toBeUndefined();
  act(() => task().onPress());
  expect(get('QueueBadge').request).toBe(1);
  expect(get('Toolbar').results).toBe(false);
  await act(async () => files.onSaved?.('file:///one.png'));
  expect(get('Toolbar').results).toBe(true);
  expect(button('run-reuse-settings').accessibilityLabel).toBe('Reuse settings');
  expect(saving()).toEqual(['Saving']);
  expect(texts()).toEqual(expect.arrayContaining(['#dbf9678d', '1 of 2']));
  act(() => files.onDownloadProgress?.(100));
  expect(task().accessibilityValue).toEqual({ text: '100%' });
  expect(saving()).toEqual(['Saving']);
  await act(async () => {
    files.onSaved?.('file:///two.png');
    end.resolve();
  });
  expect(saving()).toEqual([]);
  expect(view.root.findAllByProps({ testID: 'run-status' })).toHaveLength(0);
  expect(preview().generatedMedia).toEqual(['file:///one.png', 'file:///two.png']);
});

test('large text on a narrow toolbar retains both actions and the full spoken edit target during saving', async () => {
  const window = Dimensions.get('window');
  const end = deferred<void>();
  try {
    back();
    act(() => {
      Dimensions.set({ window: { ...window, width: 320, fontScale: 2 } });
      button('run-toolbar').onLayout({ nativeEvent: { layout: { width: 320 } } });
    });
    mockClient.submitPrompt.mockResolvedValueOnce({ promptId: 'narrow', completion: end.promise });
    await act(async () => {
      button('generate-button').onPress();
    });
    const files = mockWatch.get('narrow')!;
    act(() => files.onResultsFound?.(2));
    expect(texts()).toEqual(expect.arrayContaining(['Nodes', 'Saving']));
    expect(view.root.findAllByType('Workflow' as any)).toHaveLength(0);
    expect(button('run-browse-nodes').disabled).toBe(false);
    await act(async () => files.onSaved?.('file:///one.png'));
    expect(texts()).toEqual(expect.arrayContaining(['Edit', 'Reuse settings']));
    expect(button('run-edit-workflow').accessibilityLabel).toBe('Edit original workflow');
    act(() => Dimensions.set({ window: { ...window, fontScale: 1 } }));
    expect(texts()).toContain('Edit workflow');
  } finally {
    await act(async () => {
      Dimensions.set({ window });
      end.resolve();
    });
  }
});

test('cancellation and late frames from A cannot supply the status or steps for B on the same node', async () => {
  const first = deferred<void>();
  const second = deferred<void>();
  mockClient.submitPrompt
    .mockResolvedValueOnce({ promptId: 'first', completion: first.promise })
    .mockResolvedValueOnce({ promptId: 'second', completion: second.promise });
  const generate = () =>
    act(async () => {
      button('generate-button').onPress();
    });
  await generate();
  const a = mockClient.submitPrompt.mock.calls[0][2];
  act(() => {
    a.onNodeStart('57');
    a.onProgress(16, 20);
  });
  await generate();
  expect(get('Track')).toMatchObject({ phaseKey: 'local-1:node:57', value: 0.8 });
  await act(async () => first.reject(new GenerationAbortedError('Cancelled')));
  expect(button('run-status').accessibilityLabel).toBe('Queued, Job second, open queue');
  expect(view.root.findAllByType('Track' as any)).toHaveLength(0);
  const b = mockClient.submitPrompt.mock.calls[1][2];
  act(() => {
    b.onNodeStart('57');
    b.onProgress(1, 20);
    a.onProgress(20, 20);
  });
  expect(get('Track')).toMatchObject({ phaseKey: 'local-2:node:57', value: 0.05 });
  expect(texts()).toContain('5%');
  expect(button('run-status').accessibilityValue.text).toContain('1 / 20 steps');
  act(() => mockWatch.get('second')!.onResultsFound?.(1));
  expect(button('run-status').accessibilityLabel).toBe('Saving, Job second, open queue');
  expect(get('Track')).toMatchObject({ phaseKey: 'local-2:saving', value: 0 });
  await act(async () => second.resolve());
  expect(view.root.findAllByType('Track' as any)).toHaveLength(0);
  expect(button('generate-button').disabled).toBe(false);
});

test('the fourth job is identified once, then runs before its first node name arrives', async () => {
  const end = deferred<void>();
  mockClient.submitPrompt.mockResolvedValueOnce({ promptId: 'fourth-job', completion: end.promise });
  mockClient.getQueue.mockResolvedValue({
    queue_running: [[0, 'other']],
    queue_pending: [
      [1, 'two'],
      [2, 'three'],
      [3, 'fourth-job'],
    ],
  });
  await act(async () => {
    get('Toolbar').onGenerate();
  });
  expect(texts()).not.toContain('Queued');
  expect(texts().filter((line) => line.includes('Queued · Position'))).toEqual(['Queued · Position 4']);
  expect(texts()).not.toContain('Generating');
  expect(texts()).not.toContain('Waiting for execution');
  expect(texts().filter((line) => line === '#fourth-j')).toHaveLength(1);
  expect(button('run-status').accessibilityLabel).toBe('Queue position 4, Job fourth-j, open queue');
  await results();
  expect(texts()).not.toContain('Queued');
  expect(texts().filter((line) => line === 'Queued · Position 4')).toHaveLength(1);
  expect(texts().filter((line) => line === '#fourth-j')).toHaveLength(1);
  expect(button('run-status').accessibilityLabel).toBe('Queue position 4, Job fourth-j, open queue');
  act(() => button('run-status').onPress());
  expect(get('QueueBadge').request).toBe(1);
  back();
  const events = mockClient.submitPrompt.mock.calls[0][2];
  act(() => events.onExecutionStart());
  expect(button('run-status').accessibilityLabel).toBe('Generating, Job fourth-j, open queue');
  act(() => button('run-status').onPress());
  expect(get('QueueBadge').request).toBe(2);
  await results();
  expect(texts().filter((line) => line === 'Generating')).toHaveLength(1);
  expect(texts()).toContain('#fourth-j');
  expect(texts()).not.toContain('Queued');
  expect(texts().some((line) => line.includes('Queued · Position'))).toBe(false);
  act(() => events.onNodeStart('8'));
  act(() => events.onProgress(7, 8));
  expect(texts()).not.toContain('Node 8');
  expect(texts()).toContain('88%');
  expect(button('run-status').accessibilityValue.text).toContain('7 / 8 steps');
  expect(get('Track')).toMatchObject({ phaseKey: 'local-1:node:8', value: 7 / 8 });
  back();
  expect(button('run-status').accessibilityLabel).toBe('Generating, Node 8, open queue');
  await act(async () => end.resolve());
});

test('the accepted job retains its place during a second POST, with the count visible once after acceptance', async () => {
  const first = deferred<void>();
  const second = deferred<void>();
  const post = deferred<{ promptId: string; completion: Promise<void> }>();
  mockClient.submitPrompt
    .mockResolvedValueOnce({ promptId: 'first', completion: first.promise })
    .mockReturnValueOnce(post.promise);
  mockClient.getQueue.mockResolvedValue({
    queue_running: [],
    queue_pending: [
      [1, 'first'],
      [2, 'second'],
    ],
  });
  await act(async () => {
    get('Toolbar').onGenerate();
  });
  await results();
  expect(button('run-status').accessibilityLabel).toBe('Queue position 1, Job first, open queue');
  await act(async () => {
    get('Toolbar').onGenerate();
  });
  expect(texts().filter((text) => text === 'Submitting')).toHaveLength(1);
  expect(button('run-status').accessibilityLabel).toBe('Queue position 1, Job first, open queue');
  await act(async () => post.resolve({ promptId: 'second', completion: second.promise }));
  expect(texts()).not.toContain('2 active jobs');
  expect(button('run-status').accessibilityLabel).toBe('Queue position 2, Job second, 2 active jobs, open queue');
  expect(texts()).not.toContain('Submitting');
  await act(async () => second.resolve());
  expect(button('run-status').accessibilityLabel).toBe('Queue position 1, Job first, open queue');
  await act(async () => first.resolve());
});

test('a running queue row confirms execution without socket events, a stale pending row cannot rewind it', async () => {
  const end = deferred<void>();
  mockClient.submitPrompt.mockResolvedValueOnce({ promptId: 'first', completion: end.promise });
  mockClient.getQueue.mockResolvedValue({ queue_running: [[0, 'first']], queue_pending: [] });
  await act(async () => {
    get('Toolbar').onGenerate();
  });
  expect(preview()).toMatchObject({
    status: 'generating',
    activePromptId: 'first',
    currentNodeId: undefined,
    waitingPromptId: undefined,
  });
  expect(texts()).toContain('Generating');
  expect(texts()).not.toContain('Queued');
  await act(async () => end.resolve());
  const pending = deferred<unknown>();
  const second = deferred<void>();
  mockClient.submitPrompt.mockResolvedValueOnce({ promptId: 'second', completion: second.promise });
  mockClient.getQueue.mockReturnValueOnce(pending.promise);
  await act(async () => {
    get('Toolbar').onGenerate();
  });
  expect(texts()).toContain('Queued');
  act(() => mockClient.submitPrompt.mock.calls[1][2].onExecutionStart());
  await act(async () => pending.resolve({ queue_running: [], queue_pending: [[0, 'second']] }));
  expect(texts()).toContain('Generating');
  expect(texts()).not.toContain('Queued');
  expect(texts()).toContain('#second');
  await act(async () => second.resolve());
});

test.each(['onExecutionStart', 'onProgress', 'onNodeComplete'])(
  'a signal from %s before the first node keeps A running when B queues',
  async (signal) => {
    const a = deferred<void>();
    const b = deferred<void>();
    const post = deferred<{ promptId: string; completion: Promise<void> }>();
    mockClient.submitPrompt.mockReturnValueOnce(post.promise);
    await act(async () => {
      get('Toolbar').onGenerate();
    });
    const events = mockClient.submitPrompt.mock.calls[0][2];
    act(() => {
      if (signal === 'onProgress') events.onProgress(0, 100);
      else if (signal === 'onNodeComplete') events.onNodeComplete('57', 2, 1);
      else events.onExecutionStart();
    });
    await results();
    expect(texts()).toContain('Submitting');
    expect(texts()).not.toContain('Generating');
    await act(async () => post.resolve({ promptId: 'first', completion: a.promise }));
    expect(preview()).toMatchObject({ status: 'generating', activePromptId: 'first', waitingPromptId: undefined });
    act(() => get('Toolbar').onEdit());
    mockClient.submitPrompt.mockResolvedValueOnce({ promptId: 'second', completion: b.promise });
    mockClient.getQueue.mockResolvedValue({ queue_running: [[0, 'first']], queue_pending: [[1, 'second']] });
    await act(async () => {
      get('Toolbar').onGenerate();
    });
    expect(preview()).toMatchObject({
      status: 'generating',
      activePromptId: 'first',
      waitingPromptId: 'second',
      outstanding: 2,
    });
    expect(texts()).toContain('Generating');
    expect(texts()).toContain('#first');
    expect(texts()).toContain('Queued · Position 2');
    expect(texts()).toContain('#second');
    expect(button('run-waiting-job').accessibilityLabel).toBe('Queue position 2, Job second, open queue');
    act(() => events.onNodeStart('57'));
    expect(button('run-status').accessibilityLabel).toBe('Generating, KSampler, Job first, 2 active jobs, open queue');
    act(() => button('run-waiting-job').onPress());
    expect(get('QueueBadge').request).toBe(1);
    await act(async () => a.resolve());
    expect(preview()).toMatchObject({ status: 'queued', activePromptId: 'second' });
    act(() => events.onNodeStart('57'));
    expect(texts().filter((text) => text === 'Queued · Position 2')).toHaveLength(1);
    expect(button('run-status').accessibilityLabel).toBe('Queue position 2, Job second, open queue');
    expect(texts()).not.toContain('Queued');
    expect(texts()).not.toContain('Generating');
    await act(async () => b.resolve());
  },
);

test('an unreadable queue keeps the accepted job queued until progress, including above the prior image', async () => {
  const old = deferred<void>();
  mockClient.submitPrompt.mockResolvedValueOnce({ promptId: 'old', completion: old.promise });
  await act(async () => {
    get('Toolbar').onGenerate();
  });
  await act(async () => {
    mockWatch.get('old')!.onResultsFound?.(1);
    mockWatch.get('old')!.onSaved?.('file:///old.png');
    old.resolve();
  });
  const end = deferred<void>();
  mockClient.getQueue.mockRejectedValue(new Error('unreachable'));
  mockClient.submitPrompt.mockResolvedValueOnce({ promptId: 'next', completion: end.promise });
  await act(async () => {
    get('Toolbar').onGenerate();
  });
  expect(texts()).toContain('Queued');
  expect(texts()).not.toContain('Generating');
  expect(texts().some((line) => line.includes('Queued · Position'))).toBe(false);
  expect(button('run-status').accessibilityLabel).toBe('Queued, Job next, open queue');
  expect(texts().filter((text) => text === 'Queued')).toHaveLength(1);
  expect(preview()).toMatchObject({ generatedMedia: ['file:///old.png'], waitingPromptId: 'next' });
  act(() => mockClient.submitPrompt.mock.calls.at(-1)![2].onExecutionStart());
  expect(texts()).toContain('Generating');
  expect(texts()).toContain('#next');
  expect(texts()).not.toContain('Queued');
  expect(preview()).toMatchObject({ generatedMedia: ['file:///old.png'], waitingPromptId: undefined });
  await act(async () => end.resolve());
});

test('a second request has its own queue identity, and a refusal does not replace the last result', async () => {
  const a = deferred<void>();
  const b = deferred<void>();
  mockClient.submitPrompt.mockResolvedValueOnce({ promptId: 'first', completion: a.promise });
  await act(async () => {
    get('Toolbar').onGenerate();
  });
  act(() => mockClient.submitPrompt.mock.calls[0][2].onNodeStart('57'));
  mockClient.submitPrompt.mockResolvedValueOnce({ promptId: 'second', completion: b.promise });
  mockClient.getQueue.mockResolvedValue({ queue_running: [[0, 'first']], queue_pending: [[1, 'second']] });
  await act(async () => {
    get('Toolbar').onGenerate();
  });
  expect(preview()).toMatchObject({ activeRunId: 'local-1', currentNodeId: '57', waitingPromptId: 'second' });
  expect(texts()).toContain('Queued · Position 2');
  expect(texts()).toContain('#second');
  expect(texts()).toContain('KSampler');
  expect(texts()).toContain('Generating');
  expect(texts()).not.toContain('Queued');
  await act(async () => {
    a.resolve();
  });
  expect(preview()).toMatchObject({ activeRunId: 'local-2', waitingPromptId: 'second' });
  expect(texts()).toContain('Queued · Position 2');
  expect(button('run-status').accessibilityLabel).toBe('Queue position 2, Job second, open queue');
  expect(texts()).not.toContain('Queued');
  expect(texts()).not.toContain('Generating');
  await act(async () => {
    mockWatch.get('second')!.onResultsFound?.(1);
    mockWatch.get('second')!.onSaved?.('file:///b.png');
    b.resolve();
  });
  mockClient.submitPrompt.mockRejectedValueOnce(
    new PromptRejectedError('Model missing', JSON.stringify({ node_errors: { '57': { errors: [{}] } } })),
  );
  await act(async () => {
    get('Toolbar').onGenerate();
  });
  expect(preview()).toMatchObject({ resultsKey: 'second', generatedMedia: ['file:///b.png'] });
  expect(texts()).toContain('Sampler unavailable');
  expect(view.root.findAllByType('Toolbar' as any)).toHaveLength(0);
  act(() => button('run-dismiss-error').onPress());
  expect(texts()).not.toContain('Sampler unavailable');
  expect(get('Toolbar')).toBeTruthy();
  act(() => button('run-menu-issue').onPress());
  expect(texts()).toContain('Sampler unavailable');
  const rejection = view.root.findByProps({ testID: 'run-repair' });
  expect(rejection.props.children).toBe('Review sampler');
  await act(async () => rejection.props.onPress());
  expect(get('NodeHeading').id).toBe('57');
});

test('Agent shares the submit lock, and an inactive route cannot queue a run', async () => {
  act(() => get('Nodes').onOpen('57'));
  act(() => get('NodeActionsMenu').onAsk('57'));
  expect(get('Chat').nodeId).toBe('57');
  mockNavigation.isFocused.mockReturnValue(false);
  expect(get('Chat').onRunWorkflow()).toBe(false);
  mockNavigation.isFocused.mockReturnValue(true);
  const end = deferred<void>();
  const report = jest.fn();
  mockClient.submitPrompt.mockResolvedValueOnce({ promptId: 'assistant', completion: end.promise });
  await act(async () => {
    expect(get('Chat').onRunWorkflow(report)).toBe(true);
    expect(get('Chat').onRunWorkflow(report)).toBe(false);
  });
  expect(mockClient.submitPrompt).toHaveBeenCalledTimes(1);
  expect(report.mock.calls.map(([s]) => s.target?.promptId)).toEqual(['local-1', 'assistant']);
  expect(get('Chat').nodeId).toBe('57');
  const accepted = report.mock.calls[1][0].target;
  expect(accepted).toMatchObject({ serverId: 's', workflowId: 'w', queuedAt: expect.any(Number) });
  expect(view.root.findAllByType('Toolbar' as any)).toHaveLength(0);
  mockPending.push(accepted);
  act(() => get('Chat').onViewRun(accepted));
  expect(get('Toolbar').progressOnly).toBe(true);
  back();
  expect(get('Chat').nodeId).toBe('57');
  await act(async () => end.resolve());
  expect(report).toHaveBeenLastCalledWith({ target: accepted, settled: true });
  back();
  expect(get('NodeHeading').id).toBe('57');
});

test('restore the previous result after a total download failure, but prefer a partially saved new job', async () => {
  async function begin(promptId: string, count: number) {
    const end = deferred<void>();
    mockClient.submitPrompt.mockResolvedValueOnce({ promptId, completion: end.promise });
    await act(async () => {
      get('Toolbar').onGenerate();
    });
    await act(async () => {
      mockWatch.get(promptId)!.onResultsFound?.(count);
    });
    expect(preview()).toMatchObject({ status: 'downloading', waitingPromptId: undefined });
    return end;
  }
  const first = await begin('first', 1);
  await act(async () => {
    mockWatch.get('first')!.onSaved?.('a.png');
    first.resolve();
  });
  const failure = await begin('no-saves', 2);
  expect(preview()).toMatchObject({ resultsKey: 'no-saves', pendingResults: 2, generatedMedia: [] });
  await act(async () => {
    failure.resolve();
  });
  expect(preview()).toMatchObject({ resultsKey: 'first', pendingResults: 0, generatedMedia: ['a.png'] });
  const partial = await begin('partial', 2);
  await act(async () => {
    mockWatch.get('partial')!.onSaved?.('b.png');
    partial.resolve();
  });
  expect(preview()).toMatchObject({ resultsKey: 'partial', pendingResults: 0, generatedMedia: ['b.png'] });
});

describe('numeric drafts with the software keyboard still open', () => {
  const input = (title: string) => {
    const row = view.root.findByProps({ title });
    return row.findByType((title === 'Denoise' ? 'Readout' : 'InputField') as never).props;
  };
  const edit = (title: string, text: string) => {
    const field = input(title);
    field.onFocus?.();
    field.onChangeText(text);
  };
  const open = (id: string) => act(() => get('Nodes').onOpen(id));
  const value = (key: string, id = '57') => mockModel.workflow[id].inputs[key];

  test('entering a connected node preserves the parent draft. Each Apply writes only its own node', () => {
    open('57');
    const steps = input('Steps');
    act(() => {
      edit('Steps', '30');
      get('Editor').onOpen('12');
    });
    expect(value('steps')).toBe(24);
    act(() => edit('Noise seed', '303'));
    apply();
    expect(input('Steps').value).toBe('30');
    expect(value('noise_seed', '12')).toBe(303);
    act(() => steps.onBlur());
    expect(value('steps')).toBe(24);
    apply();
    expect(value('steps')).toBe(30);
    expect(mockWorkflows.updateNodeInput).toHaveBeenCalledTimes(2);
  });

  test.each([
    ['Steps', 'steps', '30', 30],
    ['Seed', 'seed', '98765', 98765],
    ['Denoise', 'denoise', '0.423', 0.42],
  ] as const)(
    'Apply reads the last %s keypress before blur and Generate sends it to the client',
    async (title, key, text, expected) => {
      open('57');
      const field = input(title);
      mockClient.submitPrompt.mockResolvedValueOnce({ promptId: 'typed', completion: Promise.resolve() });
      await act(async () => {
        edit(title, text);
        button('run-apply').onPress();
      });
      await act(async () => {
        get('Toolbar').onGenerate();
      });
      expect(mockClient.submitPrompt.mock.calls[0][0]['57'].inputs[key]).toBe(expected);
      act(() => field.onBlur());
      expect(value(key)).toBe(expected);
      expect(mockWorkflows.updateNodeInput).toHaveBeenCalledTimes(1);
    },
  );

  test.each([
    ['57', 'Seed', 'seed', 12, Number.MAX_SAFE_INTEGER],
    ['12', 'Noise seed', 'noise_seed', 42, 4095],
  ] as const)(
    '%s keeps invalid and explicit zero distinct, respecting its seed limit',
    (id, title, key, original, max) => {
      open(id);
      expect(texts().join(' ')).not.toMatch(/will not trigger image generation/i);
      for (const invalid of ['', 'not digits']) {
        act(() => edit(title, invalid));
        act(() => input(title).onBlur());
        expect(input(title).value).toBe(String(original));
        expect(mockWorkflows.updateNodeInput).not.toHaveBeenCalled();
      }
      act(() => edit(title, '0'));
      apply();
      expect(value(key, id)).toBe(0);
      open(id);
      expect(input(title).value).toBe('0');
      act(() => edit(title, '99999999999999999999'));
      apply();
      expect(value(key, id)).toBe(max);
      expect(mockWorkflows.updateNodeInput).toHaveBeenCalledTimes(2);
    },
  );

  test('a keyed editor can unmount before blur, and its late events cannot change the old node', () => {
    open('57');
    const old = input('Steps');
    act(() => {
      edit('Steps', '31');
      get('Editor').onOpen('12');
    });
    expect(value('steps')).toBe(24);
    act(() => {
      old.onChangeText('90');
      old.onBlur();
      get('AppBar').onBack();
    });
    expect(input('Steps').value).toBe('31');
    apply();
    expect(value('steps')).toBe(31);
    expect(mockWorkflows.updateNodeInput).toHaveBeenCalledTimes(1);
  });

  test.each([
    ['Steps', 'steps', '10001', 10000],
    ['CFG', 'cfg', '6.34', 6.3],
    ['Denoise', 'denoise', '0,756', 0.76],
  ] as const)('Return, blur and unmount normalize %s once', (title, key, text, expected) => {
    open('57');
    act(() => edit(title, text));
    const field = input(title);
    act(() => {
      field.onSubmitEditing();
      field.onBlur();
      button('run-apply').onPress();
    });
    expect(value(key)).toBe(expected);
    expect(mockWorkflows.updateNodeInput).toHaveBeenCalledTimes(1);
  });

  test('discard, keep editing and Apply are distinct even with a pending keypress', () => {
    open('57');
    act(() => edit('Steps', '32'));
    back();
    expect(confirmEditor().confirmText).toBe('Discard');
    act(() => confirmEditor().onClose());
    expect(input('Steps').value).toBe('32');
    expect(value('steps')).toBe(24);
    back();
    act(() => confirmEditor().onConfirm());
    open('57');
    expect(input('Steps').value).toBe('24');
    expect(mockWorkflows.updateNodeInputs).not.toHaveBeenCalled();
  });

  test('a changed target never receives the staged batch. Reload sees its newer values', () => {
    open('57');
    act(() => edit('Steps', '31'));
    act(() => input('Steps').onBlur());
    mockWorkflows.updateNodeInput('w', '57', 'steps', 29);
    apply();
    expect(confirmEditor().confirmText).toBe('Reload current values');
    expect(value('steps')).toBe(29);
    expect(input('Steps').value).toBe('31');
    act(() => confirmEditor().onConfirm());
    expect(input('Steps').value).toBe('29');
    expect(mockWorkflows.updateNodeInputs).not.toHaveBeenCalled();
  });

  test('incomplete numbers and untouched fields do not change the workflow', () => {
    open('57');
    for (const text of ['', '-', '.', '-.']) {
      act(() => edit('Steps', text));
      act(() => input('Steps').onBlur());
      expect(input('Steps').value).toBe('24');
    }
    act(() => input('CFG').onFocus());
    back();
    expect(mockWorkflows.updateNodeInput).not.toHaveBeenCalled();
  });

  test('a late blur cannot undo an explicit reset, a roll or an external edit before rerender', () => {
    open('57');
    const steps = input('Steps');
    act(() => {
      edit('Steps', '31');
      view.root.findByProps({ testID: 'run-reset-steps' }).props.onPress();
      steps.onBlur();
    });
    expect(input('Steps').value).toBe('20');
    const seed = input('Seed');
    act(() => {
      edit('Seed', '77');
      view.root.findByProps({ label: 'Randomize seed' }).props.onPress();
      seed.onBlur();
    });
    expect(input('Seed').value).toBe('654');
    expect(mockWorkflows.updateNodeInput).not.toHaveBeenCalled();
    apply();
    expect(value('steps')).toBe(20);
    expect(value('seed')).toBe(654);
    expect(mockWorkflows.updateNodeInputs).toHaveBeenCalledTimes(1);
    open('57');
    act(() => edit('CFG', '3.2'));
    mockWorkflows.updateNodeInput('w', '57', 'cfg', 7.2);
    back();
    expect(value('cfg')).toBe(7.2);
    expect(mockWorkflows.updateNodeInput).toHaveBeenCalledTimes(3);
  });

  test('an external value received while editing supersedes the draft without another write', () => {
    open('57');
    act(() => edit('Seed', '123'));
    mockWorkflows.updateNodeInput('w', '57', 'seed', 888);
    act(() => view.update(<RunWorkflowScreen />));
    expect(input('Seed').value).toBe('888');
    back();
    expect(mockWorkflows.updateNodeInput).toHaveBeenCalledTimes(1);
  });

  test('switching to Random and receiving a new seed is immune to the old input blur', () => {
    open('57');
    const seed = input('Seed');
    act(() => edit('Seed', '77'));
    act(() => get('Mode').onChange('Random'));
    expect(useSeedModeStore.getState().modes.w['57\nseed']).toBe(false);
    apply();
    mockWorkflows.updateNodeInput('w', '57', 'seed', 101);
    act(() => seed.onBlur());
    expect(value('seed')).toBe(101);
    expect(useSeedModeStore.getState().modes.w['57\nseed']).toBeUndefined();
  });

  test('Agent sees the edits even though it hides the editor without unmounting it', () => {
    open('57');
    act(() => {
      edit('Steps', '45');
      get('NodeActionsMenu').onAsk('57');
    });
    expect(confirmEditor().confirmText).toBe('Apply and ask');
    expect(value('steps')).toBe(24);
    act(() => confirmEditor().onConfirm());
    expect(get('Chat').nodeId).toBe('57');
    expect(value('steps')).toBe(45);
    back();
    expect(input('Steps').value).toBe('45');
  });
});

const historyAsset = (id: string, promptId: string, path: string, destination?: string): MediaAsset => ({
  id,
  serverId: 's',
  workflowId: 'w',
  kind: 'image',
  path,
  metadata: {
    originalUrl: path,
    promptId,
    destination,
    timestamp: '2026-12-12T19:00:00Z',
  },
});
const openHistory = (run: HistoryRun) => {
  act(() => button('run-history').onPress());
  const { fromRun, serverId, workflowId } = mockRouter.navigate.mock.calls.at(-1)![0].params;
  act(() => {
    expect(openHistoricalRun(fromRun, serverId, workflowId, run)).toBe(true);
  });
  expect(get('Toolbar').results).toBe(true);
};

test('editing from a second same-URL result keeps that cover through a hidden pager and forgets it on the next job', () => {
  const path = 'https://example.test/results/latest.png';
  const first = historyAsset('first', 'job', path);
  const second = historyAsset('second', 'job', path);
  mockIndexed = [first, second];
  openHistory(historyRuns(mockIndexed)[0]);
  const pager = mockPreview.mock.calls.at(-1)![1];
  act(() => pager.onSelectionChange('second'));
  act(() => pager.onEditWorkflow());
  expect(get('Toolbar').results).toBe(false);
  expect(get('Create').selectedId).toBe('second');
  const next = historyAsset('next', 'new-job', path);
  mockIndexed = [...mockIndexed, next];
  openHistory(historyRuns([next])[0]);
  act(() => pager.onSelectionChange('first'));
  expect(get('Create').selectedId).toBeUndefined();
  act(() => mockPreview.mock.calls.at(-1)![1].onSelectionChange('next'));
  expect(get('Create').selectedId).toBe('next');
});

test('Open run during saving keeps existing files and slots, accepts later saves only while this job is selected', async () => {
  const done = deferred<void>();
  mockClient.submitPrompt.mockResolvedValueOnce({ promptId: 'live', completion: done.promise });
  await act(async () => {
    get('Toolbar').onGenerate();
  });
  const callbacks = mockWatch.get('live')!;
  act(() => {
    callbacks.onResultsFound?.(4);
    callbacks.onSaved?.('1.png');
  });
  const [first] = historyRuns([historyAsset('id1', 'live', '1.png')]);
  // Its next output lands while the user is reading the already-open History screen.
  act(() => callbacks.onSaved?.('2.png'));
  openHistory(first);
  expect(preview()).toMatchObject({ resultsKey: 'live', generatedMedia: ['1.png', '2.png'], pendingResults: 2 });
  expect(preview().assetIds[0]).toBe('id1');
  act(() => callbacks.onSaved?.('3.png'));
  expect(preview()).toMatchObject({ generatedMedia: ['1.png', '2.png', '3.png'], pendingResults: 1 });
  const [second] = historyRuns([historyAsset('other', 'live', '1.png', 'changed')]);
  openHistory(second);
  await act(async () => {
    callbacks.onSaved?.('4.png');
    done.resolve();
  });
  expect(preview()).toMatchObject({
    resultsKey: JSON.stringify(['changed', 'live']),
    generatedMedia: ['1.png'],
    assetIds: ['other'],
    pendingResults: 0,
  });
});

test('the real history target and index subscription keep each same-address slot bound to its ID', () => {
  const url = 'https://s.invalid/view?filename=same.png';
  const five = historyAsset('5', 'same', url);
  const six = historyAsset('6', 'same', url, 'second');
  const seven = historyAsset('7', 'same', url, 'second');
  const [first, second] = historyRuns([five, six, seven]);
  openHistory(second);
  expect(preview()).toMatchObject({ generatedMedia: [url, url], assetIds: ['6', '7'] });
  const receive = mockSubscribe.mock.calls.at(-1)![0];
  act(() => receive({ assets: [five, seven] }, { assets: [five, six, seven] }));
  expect(preview()).toMatchObject({ generatedMedia: [url], assetIds: ['7'] });
  openHistory(first);
  expect(preview()).toMatchObject({ generatedMedia: [url], assetIds: ['5'] });
  act(() => receive({ assets: [five] }, { assets: [five, seven] }));
  expect(preview()).toMatchObject({ generatedMedia: [url], assetIds: ['5'] });
});

test('Open run follows background saves by ID even when there is no mounted submission listener', () => {
  const url = 'https://s.invalid/view?filename=same.png';
  const first = historyAsset('first', 'same', url, 'active');
  const second = historyAsset('second', 'same', url, 'active');
  const earlier = historyAsset('earlier', 'same', url);
  const unrelated = historyAsset('unrelated', 'different', url, 'active');
  const receive = mockSubscribe.mock.calls.at(-1)![0];
  openHistory(historyRuns([first])[0]);
  act(() => receive({ assets: [earlier, unrelated, second, first] }, { assets: [first] }));
  expect(preview()).toMatchObject({ generatedMedia: [url, url], assetIds: ['first', 'second'], pendingResults: 0 });
  openHistory(historyRuns([earlier])[0]);
  const third = historyAsset('third', 'same', '3.png', 'active');
  act(() =>
    receive({ assets: [third, earlier, unrelated, second, first] }, { assets: [earlier, unrelated, second, first] }),
  );
  expect(preview()).toMatchObject({ generatedMedia: [url], assetIds: ['earlier'] });
});

test('the index update and its live save callback together add just one page', async () => {
  const done = deferred<void>();
  mockClient.submitPrompt.mockResolvedValueOnce({ promptId: 'live', completion: done.promise });
  await act(async () => {
    get('Toolbar').onGenerate();
  });
  const callbacks = mockWatch.get('live')!;
  act(() => {
    callbacks.onResultsFound?.(2);
    callbacks.onSaved?.('first.png');
  });
  const first = historyAsset('id1', 'live', 'first.png');
  const second = historyAsset('id2', 'live', 'next.png');
  openHistory(historyRuns([first])[0]);
  const receive = mockSubscribe.mock.calls.at(-1)![0];
  await act(async () => {
    receive({ assets: [second, first] }, { assets: [first] });
    callbacks.onSaved?.('next.png');
    done.resolve();
  });
  expect(preview()).toMatchObject({
    generatedMedia: ['first.png', 'next.png'],
    assetIds: ['id1', 'id2'],
    pendingResults: 0,
  });
});

test('Open run refreshes the tapped group when the background save preceded the tap and no later event arrives', () => {
  const first = historyAsset('first', 'same', 'shared.png', 'active');
  const snapshot = historyRuns([first])[0];
  const second = historyAsset('second', 'same', '2.png', 'active');
  const other = historyAsset('other', 'same', 'shared.png');
  const another = { ...second, id: 'server', serverId: 'other' };
  const anotherFlow = { ...second, id: 'workflow', workflowId: 'other' };
  mockIndexed = [other, another, second, anotherFlow, first];
  openHistory(snapshot);
  expect(preview()).toMatchObject({
    generatedMedia: ['shared.png', '2.png'],
    assetIds: ['first', 'second'],
    pendingResults: 0,
  });
});

test('a removed History selection cannot silently become a replacement with the same address', () => {
  const first = historyAsset('original', 'same', 'shared.png', 'active');
  const snapshot = historyRuns([first])[0];
  mockIndexed = [{ ...first, id: 'different' }];
  openHistory(snapshot);
  expect(preview()).toMatchObject({ assetIds: ['original'] });
});

describe('04A creation through the actual Run route', () => {
  beforeEach(() => {
    back();
  });
  const second = () => {
    const item = historyAsset('second', 'fresh', 'file:///same.png');
    item.metadata.workflow = {
      ...mockGraph,
      '57': { ...mockGraph['57'], inputs: { ...mockGraph['57'].inputs, seed: 0, steps: 21 } },
    };
    item.metadata.producedBy = { serverId: 's', workflowBindingId: 'w', workflowAssetId: 'original' };
    return item;
  };
  const route = async (extra: typeof mockRoute) => {
    mockRoute = extra;
    await act(async () => {
      view.update(<RunWorkflowScreen />);
    });
  };
  test('the cover stays through acceptance. First saved output changes the buttons and the selected second ID is reused', async () => {
    const waiting = deferred<void>();
    expect(get('Toolbar').results).toBe(false);
    expect(get('Create').hasResults).toBe(false);
    expect(view.root.findAllByProps({ testID: 'run-reuse-settings' })).toHaveLength(0);
    mockClient.submitPrompt.mockResolvedValueOnce({ promptId: 'fresh', completion: waiting.promise });
    await act(async () => {
      button('generate-button').onPress();
    });
    expect(get('QueueBadge').eventKey).toBe('fresh');
    expect(get('Toolbar').results).toBe(false);
    expect(get('Create').active).toBe(true);
    act(() => mockWatch.get('fresh')!.onResultsFound?.(2));
    expect(get('Toolbar').results).toBe(false);
    mockIndexed = [historyAsset('first', 'fresh', 'file:///same.png'), second()];
    await act(async () => {
      mockWatch.get('fresh')!.onSaved?.('file:///same.png');
    });
    expect(get('Toolbar').results).toBe(true);
    const callbacks = mockPreview.mock.calls.at(-1)![1];
    act(() => {
      callbacks.onFirstDisplay('fresh');
      callbacks.onSelectionChange('first');
    });
    expect(get('Shutter').eventKey).toBe('fresh');
    await act(async () => {
      mockWatch.get('fresh')!.onSaved?.('file:///second.png');
      waiting.resolve();
    });
    act(() => callbacks.onSelectionChange('second'));
    act(() => button('run-action-slot').onLayout({ nativeEvent: { layout: { width: 196.672, height: 54 } } }));
    expect(mockPreview.mock.calls.at(-1)![1].reuseOrigin).toMatchObject({
      width: 196.672,
      height: 54,
      right: 21,
      bottom: 12,
    });
    let presence = 0;
    const handoff = { get: () => presence };
    act(() => callbacks.onViewerChange(handoff));
    const toolbar = () => button('run-result-actions');
    expect(toolbar().pointerEvents).toBe('none');
    expect(toolbar().accessibilityElementsHidden).toBe(true);
    expect(toolbar().style.read().opacity).toBe(1);
    for (const id of ['run-edit-workflow', 'run-reuse-settings']) {
      expect(button(id).disabled).toBe(true);
      expect(button(id).onPress).toBeUndefined();
    }
    presence = 0.01;
    expect(toolbar().style.read().opacity).toBe(0);
    presence = 0;
    expect(toolbar().style.read().opacity).toBe(1);
    expect(button('run-reuse-settings').disabled).toBe(true);
    act(() => callbacks.onViewerChange(undefined));
    expect(toolbar().pointerEvents).toBe('auto');
    expect(button('run-edit-workflow').disabled).toBe(false);
    expect(button('run-reuse-settings').disabled).toBe(false);
    act(() => button('run-reuse-settings').onPress());
    expect(get('Parameters').assetId).toBe('second');
    act(() => get('Parameters').onStartEditing('second'));
    expect(mockRouter.push).toHaveBeenCalledWith({
      pathname: '/workflow/[serverId]/run/[workflowId]',
      params: { serverId: 's', workflowId: 'w', reuseAssetId: 'second' },
    });
  });
  test('the numeric field and generated request use the second image, not the current workflow or first same-URL item', async () => {
    const item = second();
    mockIndexed = [historyAsset('first', 'fresh', item.path), item];
    await route({ reuseAssetId: 'second', ask: '1' });
    expect(get('Chat')).toMatchObject({ serverId: 's', workflowId: 'w', reuseAssetId: 'second' });
    back();
    expect(get('Create').source).toBe(item);
    act(() => get('Create').onOpen('57'));
    const steps = view.root.findByProps({ title: 'Steps' }).findByType('InputField' as never).props;
    act(() => {
      steps.onFocus?.();
      steps.onChangeText('29');
      button('run-apply').onPress();
    });
    expect(getRunDraft('s', 'w', 'second')!['57'].inputs.steps).toBe(29);
    mockClient.submitPrompt.mockResolvedValueOnce({ promptId: 'copy', completion: Promise.resolve() });
    await act(async () => {
      button('generate-button').onPress();
    });
    expect(mockClient.submitPrompt.mock.calls[0][0]['57'].inputs).toMatchObject({ steps: 29, seed: 0 });
    expect(mockGraph['57'].inputs).toMatchObject({ steps: 24, seed: 12 });
    expect(item.metadata.workflow!['57'].inputs).toMatchObject({ steps: 21, seed: 0 });
    const stale = button('generate-button').onPress;
    mockIndexed.pop();
    expect(stale()).toBe(false);
    await route({ reuseAssetId: 'second' });
    expect(get('Empty').title).toBe('Settings unavailable');
    expect(mockClient.submitPrompt).toHaveBeenCalledTimes(1);
  });
  test('editing during a run wins over automatic arrival and no extra submission is made', async () => {
    const waiting = deferred<void>();
    mockClient.submitPrompt.mockResolvedValueOnce({ promptId: 'arrive', completion: waiting.promise });
    await act(async () => {
      button('generate-button').onPress();
    });
    act(() => get('Create').onOpen('57'));
    await act(async () => {
      mockWatch.get('arrive')!.onResultsFound?.(1);
      mockWatch.get('arrive')!.onSaved?.('file:///arrived.png');
      waiting.resolve();
    });
    expect(get('NodeHeading').id).toBe('57');
    act(() => button('run-apply').onPress());
    expect(get('Create').hasResults).toBe(true);
    expect(get('Toolbar').results).toBe(false);
    expect(mockClient.submitPrompt).toHaveBeenCalledTimes(1);
  });
});

test.each([true, false])('a broken link has one way out, missing connection=%s', async (connection) => {
  mockRoute = connection ? { serverId: 'removed' } : { workflowId: 'not-saved' };
  await act(async () => view.update(<RunWorkflowScreen />));
  expect(get('Empty').title).toBe(connection ? 'Connection unavailable' : 'Workflow unavailable');
  const action = get('Empty').action.props;
  expect(action.children).toBe(connection ? 'Open Gallery' : 'Go back');
  act(() => action.onPress());
  if (connection) expect(mockRouter.replace).toHaveBeenCalledWith('/gallery');
  else expect(mockRouter.back).toHaveBeenCalledTimes(1);
  expect(mockClient.submitPrompt).not.toHaveBeenCalled();
});

test.each([false, true])(
  'the first file after a total download failure respects a later History choice=%s',
  async (chosen) => {
    back();
    const finished = deferred<void>();
    mockClient.submitPrompt.mockResolvedValueOnce({ promptId: 'recover', completion: finished.promise });
    await act(async () => {
      get('Toolbar').onGenerate();
    });
    await act(async () => {
      mockWatch.get('recover')!.onResultsFound?.(2);
      finished.resolve();
    });
    const receipt = { serverId: 's', workflowId: 'w', promptId: 'recover', queuedAt: Date.now() };
    mockPending.push(receipt);
    act(() =>
      jest
        .requireActual('@/features/generation/stores/run-failure-store')
        .reportRunFailure('s', 'w', { kind: 'save', pending: receipt, message: 'Not saved' }),
    );
    const original = historyAsset('kept', 'other', 'kept.png');
    mockIndexed = [original];
    if (chosen) openHistory(historyRuns(mockIndexed)[0]);
    const add = (asset: MediaAsset, at: number) => {
      const previous = mockIndexed;
      asset.metadata.timestamp = new Date(at).toISOString();
      mockIndexed = [asset, ...previous];
      act(() => mockSubscribe.mock.calls.at(-1)![0]({ assets: mockIndexed }, { assets: previous }));
    };
    add(historyAsset('old', 'recover', 'wrong.png'), receipt.queuedAt - 1);
    add(historyAsset('moved', 'recover', 'elsewhere.png', 'moved'), receipt.queuedAt + 1);
    expect(preview().generatedMedia).toEqual(chosen ? ['kept.png'] : []);
    add(historyAsset('now', 'recover', 'first.png'), receipt.queuedAt + 2);
    add(historyAsset('night', 'recover', 'second.png'), receipt.queuedAt + 3);
    expect(preview().generatedMedia).toEqual(chosen ? ['kept.png'] : ['first.png', 'second.png']);
    if (!chosen) {
      // The active failure panel owns the actions until the repaired receipt
      // retires. Model that last pending-store notification.
      mockPending.length = 0;
      await act(async () => view.update(<RunWorkflowScreen />));
    }
    expect(get('Toolbar').results).toBe(true);
    expect(mockClient.submitPrompt).toHaveBeenCalledTimes(1);
  },
);
