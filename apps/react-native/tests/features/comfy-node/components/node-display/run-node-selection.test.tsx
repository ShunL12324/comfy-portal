import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { NodeDisplayProvider } from '@/features/comfy-node/components/node-display/node-display-provider';
import { NodeHeading, RunNodeEditor } from '@/features/comfy-node/components/node-display/run-node-editor';
import { RunNodeList } from '@/features/comfy-node/components/node-display/run-node-list';
import { RunCreate } from '@/features/generation/components/run-create';
import { startNodeSettings, useNodeRead, getNodeDisplay } from '@/features/workflow/stores/node-display-store';
import { draftKey } from '@/features/workflow/stores/run-draft';
import { useSeedModeStore } from '@/features/workflow/stores/seed-mode-store';
import { useWorkflowStore } from '@/features/workflow/stores/workflow-store';
import { getNodeSchemas } from '@/services/node-schema';
import type { Workflow } from '@/features/workflow/types';
import { checkRunPrompt } from '@/features/workflow/utils/run-prompt';
import { fakeSchema, fakeWorkflow, FAKE_IO } from '../../../workflow/fixtures/node-display';

jest.mock('@/features/workflow/components/print-relay', () => ({
  usePrintSlot: () => ({}),
  workflowPlate: () => 'cover',
}));
jest.mock('@/features/generation/components/run-stage', () => ({
  usePlate: () => ({ ready: true }),
  usePrintTag: () => ({}),
  useRunRow: () => ({}),
}));
jest.mock('@/hooks/use-floating-insets', () => ({ useContentInsets: () => ({ top: 0, bottom: 0 }) }));
jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('@/features/server/stores/server-store', () => ({}));
jest.mock('@/services/network', () => ({}));
jest.mock('@/utils/uuid', () => ({ generateUUID: () => 'fresh' }));
jest.mock('react-native-reanimated', () => ({
  ...jest.requireActual('../../../../support/disclosure-motion'),
  __esModule: true,
  default: {
    View: jest.requireActual('react-native').View,
    FlatList: ({ data, renderItem, keyExtractor, ListHeaderComponent, ListFooterComponent }: any) =>
      jest.requireActual('react').createElement(
        'List',
        null,
        ListHeaderComponent,
        data.map((item: any, index: number) =>
          jest.requireActual('react').createElement('Cell', { key: keyExtractor(item) }, renderItem({ item, index })),
        ),
        ListFooterComponent,
      ),
  },
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('react-native-keyboard-controller', () => ({}));
jest.mock('@/components/ui/design-system/motion', () => ({ useRowTransitions: () => ({}), easing: () => null }));
jest.mock('@/components/ui/design-system/use-motion-reduced', () => ({ useMotionReduced: () => true }));
jest.mock('@/components/ui/design-system/transition-view', () => ({ TransitionView: 'Transition' }));
jest.mock('@/components/ui/design-system/overlays', () => ({ Sheet: 'Sheet', SheetActions: 'SheetActions' }));
jest.mock('@/components/ui/design-system/notice', () => ({ Notice: 'Notice' }));
jest.mock('@/components/ui/design-system/press-surface', () => ({ PressSurface: 'Trigger' }));
jest.mock('@/components/ui/design-system/primitives', () => ({
  Copy: 'Copy',
  Panel: 'Panel',
  Title: 'Title',
  Action: 'Action',
  useDesign: () => jest.requireActual('@/constants/design-tokens').designColors.light,
}));
jest.mock('@/components/ui/design-system/bar-actions', () => ({ BarIcon: 'GlassButton' }));
jest.mock('@/components/ui/design-system/quiet-badge', () => ({ QuietBadge: 'Badge' }));
jest.mock('@/components/ui/design-system/search-field', () => ({ SearchNoMatch: 'NoMatch' }));
jest.mock('@/components/ui/design-system/sheet-content', () => ({
  IdTag: 'IdTag',
  ItemList: 'ItemList',
  ItemRow: 'ItemRow',
  SheetLoading: 'Loading',
}));
jest.mock('@/features/comfy-node/components/node/common/node-disclosure', () => ({ NodeDisclosure: 'Disclosure' }));
jest.mock('@/components/ui/design-system/popover-menu', () => ({}));
jest.mock('@/components/ui/design-system/native-menu', () => ({ nativeMenusAvailable: false }));
jest.mock('@/components/self-ui/empty-state', () => ({ EmptyState: 'Empty' }));
jest.mock('@/components/self-ui/adaptive-sheet-components', () => ({ AdaptiveKeyboardAwareScrollView: 'Scroll' }));
jest.mock('@/features/comfy-node/components/node-display/bypass-confirm-sheet', () => ({
  BypassConfirmSheet: 'Confirm',
}));
jest.mock('@/features/comfy-node/components/node', () => 'Node');
jest.mock('@/features/comfy-node/components/prompt-focus/prompt-focus-context', () => ({
  PromptWorkspace: 'Workspace',
}));
jest.mock('@/constants/icons', () => ({
  AlertCircle: 'AlertCircle',
  ArrowUp: 'ArrowUp',
  GalleryStack: 'GalleryStack',
  Check: 'Check',
  ChevronRight: 'Arrow',
  Continue: 'Continue',
  Eye: 'Eye',
  Layers: 'Layers',
  MessageCircle: 'Message',
  MoreHorizontal: 'More',
  Pin: 'Pin',
  PinFilled: 'Filled',
  PinOff: 'PinOff',
  Play: 'Play',
  Search: 'Search',
  Workflow: 'Workflow',
}));
jest.mock('@/utils/haptics', () => ({ haptics: { selection: jest.fn() } }));
jest.mock('@/features/gallery/components/media-viewer', () => ({ MediaViewer: 'Viewer' }));
jest.mock('@/features/gallery/hooks/use-video-still', () => ({ useVideoStill: () => undefined }));
jest.mock('@/features/gallery/stores/media-store', () => ({ useMediaStore: () => [] }));
jest.mock('@/features/generation/context/generation-context', () => ({
  useGenerationStatus: () => ({ generatedMedia: [] }),
  useGenerationNodeRun: () => ({ status: 'idle' }),
}));
jest.mock('@/hooks/use-device-layout', () => ({
  useDeviceLayout: () => ({ width: 320, height: 568 }),
  usePageGutter: () => 16,
}));
jest.mock('expo-image', () => ({ Image: 'Image' }));
const mockSchemas = Object.fromEntries(Object.keys(FAKE_IO).map((type) => [type, fakeSchema(type)]));
jest.mock('@/services/node-schema', () => ({
  ...jest.requireActual('@/services/node-schema'),
  getNodeSchemas: jest.fn(async () => mockSchemas),
}));

const graph = fakeWorkflow();
const actions = { onOpen: jest.fn(), onBrowse: jest.fn(), onResults: jest.fn(), onAgent: jest.fn() };
let ui: ReactTestRenderer | undefined;
async function render(workflow: Workflow, query = '', editor = '5', key = 'wf', fields = false) {
  const tree = (
    <NodeDisplayProvider
      workflowId={key}
      serverId="studio"
      workflow={workflow}
      originalId={key === 'wf' ? undefined : 'wf'}
    >
      <RunCreate workflowId="wf" active={false} hasResults={false} {...actions} />
      <RunNodeList query={query} bottomInset={34} onClear={jest.fn()} onOpen={actions.onOpen} />
      <NodeHeading id={editor} />
      {fields && <RunNodeEditor id={editor} bottomInset={0} onOpen={actions.onOpen} />}
    </NodeDisplayProvider>
  );
  await act(async () => {
    if (ui) ui.update(tree);
    else ui = create(tree);
  });
}
function control(testID: string) {
  return ui!.root.findByProps({ testID }).props;
}
function tap(id: string) {
  act(() => {
    control(id).onPress();
  });
}
const checks = () =>
  ui!.root.findAll((n) => n.props.accessibilityRole === 'button' && /^run-node-pin-/.test(n.props.testID), {
    deep: false,
  });
const checked = () =>
  checks()
    .filter((c) => c.props.accessibilityState.selected)
    .map((c) => c.props.testID.slice('run-node-pin-'.length))
    .sort();
const home = () =>
  ui!.root
    .findAll((n) => n.props.accessibilityRole === 'button' && /^run-pin-/.test(n.props.testID), { deep: false })
    .map((c) => c.props.testID.slice('run-pin-'.length));
async function load(settings?: unknown) {
  await AsyncStorage.clear();
  if (settings) {
    await AsyncStorage.setItem(
      'cp-workflows-v2',
      JSON.stringify({
        version: 0,
        state: {
          assets: [{ id: 'asset', data: graph }],
          bindings: [{ id: 'wf', assetId: 'asset', serverId: 'studio' }],
        },
      }),
    );
    await AsyncStorage.setItem(
      'workflow-node-display',
      JSON.stringify({ version: 0, state: { displays: { wf: settings } } }),
    );
  }
  useNodeRead.setState('reading');
  await useWorkflowStore.persist.rehydrate();
  await startNodeSettings();
  expect(useNodeRead.getState()).toBe('ready');
}
afterEach(() => {
  act(() => {
    ui?.unmount();
  });
  ui = undefined;
  useSeedModeStore.setState({ modes: {} });
  jest.clearAllMocks();
});

test('50 nodes including outputs and sockets. Pins, home and editor agree on IDs even with duplicate names', async () => {
  await load({ pinnedIds: ['5', '1', '6', '2', '12:7:1'], hidden: { '12': true }, bypassed: [] });
  const all = { ...graph };
  for (let i = 0; i < 33; i++) {
    const id = String(101 + i);
    all[id] = { ...graph['5'], id };
  }
  for (const [id, n] of Object.entries(all)) all[id] = { ...n, _meta: { ...n._meta, group: 'Samples' } };
  const before = JSON.stringify(all);
  await render(all, 'Samples');
  expect(checks()).toHaveLength(50);
  expect(checked()).toEqual(['1', '5', '6']);
  expect(home()).toEqual(['5', '1', '6']);
  expect(control('run-node-pin-101').accessibilityLabel).toMatch(/^Pin Film look · /);
  expect(ui!.root.findAllByProps({ accessibilityRole: 'checkbox' })).toHaveLength(0);
  expect(ui!.root.findAllByProps({ testID: 'run-pin-count' })).toHaveLength(0);
  expect(control('run-node-pin-101').accessibilityLabel).not.toContain('#101');
  expect(control('run-node-pin').accessibilityLabel).toBe('Unpin node');
  tap('run-node-pin');
  expect(checked()).toEqual(['1', '6']);
  expect(home()).toEqual(['1', '6']);
  tap('run-node-pin-1');
  tap('run-node-pin-6');
  expect(home()).toEqual([]);
  expect(checked()).toEqual([]);
  expect(checks()).toHaveLength(50);
  await render(all, '#101');
  tap('run-node-pin-101');
  await render(all, '#13');
  tap('run-node-pin-13');
  await render(all, '#11');
  tap('run-node-pin-11');
  expect(actions.onOpen).not.toHaveBeenCalled();
  await render(all, '#13');
  tap('run-node-13');
  expect(actions.onOpen).toHaveBeenCalledWith('13');
  await render(all, '#13', '13');
  expect(control('run-node-pin').accessibilityLabel).toBe('Unpin node');
  expect(checked()).toEqual(['13']);
  tap('run-node-pin');
  await render(all, 'Samples');
  expect(checked()).toEqual(['101', '11']);
  expect(home()).toEqual(['11', '101']);
  expect(JSON.stringify(all)).toBe(before);
  expect(getNodeDisplay('wf').bypassed).toEqual([]);
});

test('opening a nested group, pinning its skipped node, then enabling its ancestors repairs execution independently', async () => {
  await load({ pinnedIds: [], hidden: { '12': true }, bypassed: ['12:7', '12'] });
  await render(graph);
  const prompt = () => checkRunPrompt(graph, getNodeDisplay('wf'), fakeSchema).prompt;
  const skipped = prompt();
  tap('run-group-12');
  tap('run-group-12:7');
  const row = () =>
    ui!.root.findAllByProps({ testID: 'run-node-12:7:1', accessibilityRole: 'button' }, { deep: false })[0].props;
  const repair = () => act(() => row().onAccessibilityAction({ nativeEvent: { actionName: 'enable' } }));
  expect(row().accessibilityActions).toContainEqual({ name: 'enable', label: 'Enable Subgraph' });
  expect(row().accessibilityHint).toContain('Bypassed in Subgraph');
  tap('run-node-pin-12:7:1');
  expect(home()).toEqual(['12:7:1']);
  expect(checked()).toEqual(home());
  expect(prompt()).toEqual(skipped);
  expect(getNodeDisplay('wf').bypassed).toEqual(['12:7', '12']);
  repair();
  expect(row().accessibilityActions).toContainEqual({ name: 'enable', label: 'Enable Subgraph' });
  expect(getNodeDisplay('wf').bypassed).toEqual(['12:7']);
  repair();
  expect(row().accessibilityActions).toEqual([
    { name: 'activate' },
    { name: 'bypass', label: 'Bypass' },
    { name: 'showMenu', label: 'Node actions' },
  ]);
  expect(prompt()).toBe(graph);
  expect(checked()).toEqual(['12:7:1']);
  expect(home()).toEqual(['12:7:1']);
});

const sampling: Workflow = {
  '5': {
    id: '5',
    class_type: 'KSampler',
    _meta: { title: 'Main Sampler' },
    inputs: { seed: 7, steps: 22, cfg: 7, sampler_name: 'euler' },
  },
  '30:1': {
    id: '30:1',
    class_type: 'KSamplerAdvanced',
    _meta: { title: 'Second Sampler' },
    inputs: { noise_seed: 0, steps: 15, cfg: 3 },
  },
};

function expectSummaries(id: string, short: string, tail: string) {
  const hint = (testID: string) =>
    ui!.root.findAllByProps({ testID, accessibilityRole: 'button' }, { deep: false })[0].props.accessibilityHint;
  expect(hint('run-pin-' + id)).toBe(short + ' · ' + tail + '. Long press for node actions');
  expect(hint('run-node-' + id)).toContain(short + ' · ' + tail + '. Long press for node actions');
  const captions = ui!.root.findAllByType('Copy' as never).map((child) => child.props.children);
  expect(captions).toContain(short);
  expect(captions.filter((text) => text === short)).toHaveLength(2);
}

test('the same Pin and Nodes rows reflect live Random and fixed 0 separately without losing the sampler details', async () => {
  await load();
  const before = JSON.stringify(sampling);
  const { setRandom } = useSeedModeStore.getState();
  setRandom('wf', '30:1', 'noise_seed', false, true);
  await render(sampling, 'Sampler');
  expectSummaries('5', 'Random · 22 steps', 'CFG 7 · euler');
  expectSummaries('30:1', 'Seed 0 · 15 steps', 'CFG 3');
  tap('run-node-pin-5');
  tap('run-node-pin-5');
  expectSummaries('5', 'Random · 22 steps', 'CFG 7 · euler');
  act(() => setRandom('wf', '5', 'seed', false, true));
  expectSummaries('5', 'Seed 7 · 22 steps', 'CFG 7 · euler');
  expectSummaries('30:1', 'Seed 0 · 15 steps', 'CFG 3');
  act(() => setRandom('wf', '30:1', 'noise_seed', true, true));
  expectSummaries('5', 'Seed 7 · 22 steps', 'CFG 7 · euler');
  expectSummaries('30:1', 'Random · 15 steps', 'CFG 3');
  expect(JSON.stringify(sampling)).toBe(before);
});

test('a saved result starts fixed in both places, and a draft override stays with that shot', async () => {
  await load();
  const draft = draftKey('studio', 'wf', 'shot');
  await render(sampling, 'Sampler', '5', draft);
  expectSummaries('5', 'Seed 7 · 22 steps', 'CFG 7 · euler');
  expectSummaries('30:1', 'Seed 0 · 15 steps', 'CFG 3');
  act(() => useSeedModeStore.getState().setRandom(draft, '5', 'seed', true, false));
  expectSummaries('5', 'Random · 22 steps', 'CFG 7 · euler');
  expectSummaries('30:1', 'Seed 0 · 15 steps', 'CFG 3');
  await render(sampling, 'Sampler', '5', draftKey('studio', 'wf', 'other'));
  expectSummaries('5', 'Seed 7 · 22 steps', 'CFG 7 · euler');
  await render(sampling, 'Sampler');
  expectSummaries('30:1', 'Random · 15 steps', 'CFG 3');
});

test('pins and the editor remain available while definitions are pending, and a late offline result cannot change them', async () => {
  await load({ pinnedIds: ['6', '2', '12:7:1', '5'], hidden: { '12': true }, bypassed: [] });
  expect(getNodeSchemas).not.toHaveBeenCalled();
  const writes = jest.mocked(AsyncStorage.setItem);
  writes.mockClear();
  let fail!: (reason: Error) => void;
  jest.mocked(getNodeSchemas).mockReturnValueOnce(
    new Promise((_, reject) => {
      fail = reject;
    }),
  );
  await render(graph, '#5');
  expect(getNodeSchemas).toHaveBeenCalledTimes(1);
  expect(home()).toEqual(['6', '5']);
  expect(checked()).toEqual(['5']);
  expect(writes).not.toHaveBeenCalled();
  tap('run-node-pin-5');
  expect(home()).toEqual(['6']);
  tap('run-node-5');
  expect(actions.onOpen).toHaveBeenCalledWith('5');
  tap('run-node-pin');
  expect(home()).toEqual(['5', '6']);
  expect(checked()).toEqual(['5']);
  expect(writes).toHaveBeenCalledTimes(2);
  await act(async () => fail(new Error('offline')));
  expect(home()).toEqual(['5', '6']);
  expect(writes).toHaveBeenCalledTimes(2);
  tap('run-node-pin-5');
  expect(home()).toEqual(['6']);
  expect(getNodeDisplay('wf')).toEqual({ pinnedIds: ['6'], bypassed: [] });
});

test('the editor and list flag a lost source together, clearing both indications as soon as the link is repaired', async () => {
  await load();
  const bad = fakeWorkflow();
  bad['4'].inputs.model = ['missing', 0];
  await render(bad, 'Detail LoRA', '4', 'wf', true);
  expect(control('run-node-4').hint).toContain('Missing input');
  tap('run-input-sources');
  expect(control('run-input-model').disabled).toBe(true);
  expect(ui!.root.findAllByProps({ children: 'Detail LoRA needs a source for Model.' })).not.toHaveLength(0);
  tap('node-report');
  expect(ui!.root.findByProps({ title: 'Report issue' }).props.open).toBe(true);
  await render(graph, 'Detail LoRA', '4', 'wf', true);
  expect(control('run-node-4').hint).not.toContain('Missing input');
  expect(control('run-input-model').disabled).toBe(false);
  expect(ui!.root.findAllByProps({ testID: 'node-report' })).toHaveLength(0);
});

test('a removed node keeps the sheet header and only the existing return action', async () => {
  await load();
  await render(graph, '', 'missing', 'wf', true);
  expect(ui!.root.findAllByProps({ children: 'This node is no longer in the workflow.' })).not.toHaveLength(0);
  expect(ui!.root.findAllByProps({ children: 'Back to nodes' })).toHaveLength(0);
  expect(ui!.root.findAllByProps({ testID: 'run-node-actions' })).toHaveLength(0);
});
