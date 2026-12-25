import { Pressable, StyleSheet } from 'react-native';
import BaseNode from '@/features/comfy-node/components/node/common/base-node';
import { NodeCardProvider } from '@/features/comfy-node/components/node/common/node-card-context';
import { designColors, designTokens as t } from '@/constants/design-tokens';
import { withOpacity } from '@/utils/color';
import { nativePress } from '../../../../support/native-press';
import { Collapsible } from '@/components/ui/design-system/collapsible';
import { advance, disclosure } from '../../../../support/disclosure-motion';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { createNodeListPosition } from '@/features/comfy-node/components/node-display/use-node-list-position';
import { RunNodeList } from '@/features/comfy-node/components/node-display/run-node-list';
import { nodeGroups } from '@/features/workflow/utils/node-browser';
import { buildNodeTree, flattenTree, indexSubgraphs } from '@/features/workflow/utils/node-tree';
const mockLayout = { duration: 200 };
jest.mock('react-native-reanimated', () => ({
  ...jest.requireActual('../../../../support/disclosure-motion'),
  __esModule: true,
  default: {
    View: jest.requireActual('react-native').View,
    FlatList: (props: any) =>
      jest.requireActual('react').createElement(
        'Rows',
        props,
        props.data.map((item: any, index: number) =>
          jest
            .requireActual('react')
            .createElement('Row', { key: props.keyExtractor(item) }, props.renderItem({ item, index })),
        ),
      ),
  },
}));
jest.mock('@/components/ui/design-system/motion', () => ({
  useRowTransitions: () => ({ layout: mockLayout }),
  easing: () => null,
}));
let mockReduced = false;
jest.mock('@/components/ui/design-system/use-motion-reduced', () => ({ useMotionReduced: () => mockReduced }));
jest.mock('@/components/ui/design-system/transition-view', () => ({ TransitionView: 'Transition' }));
jest.mock('@/components/ui/design-system/notice', () => ({ Notice: 'Notice' }));
jest.mock('@/components/ui/design-system/press-surface', () => ({ PressSurface: 'Trigger' }));
jest.mock('@/components/ui/design-system/primitives', () => ({
  Copy: 'Copy',
  Panel: 'Panel',
  useDesign: () => jest.requireActual('@/constants/design-tokens').designColors.light,
}));
jest.mock('@/components/ui/design-system/quiet-badge', () => ({ QuietBadge: 'Badge' }));
jest.mock('@/components/ui/design-system/search-field', () => ({ SearchNoMatch: 'NoMatch' }));
jest.mock('@/components/ui/design-system/sheet-content', () => ({ IdTag: 'IdTag' }));
jest.mock('@/components/self-ui/empty-state', () => ({ EmptyState: 'EmptyState' }));
jest.mock('@/constants/icons', () => ({
  MoreHorizontal: 'Icon',
  Pin: 'Icon',
  PinFilled: 'Filled',
  ChevronDown: 'Icon',
  Check: 'Icon',
  ListChecks: 'Icon',
  ChevronRight: 'Icon',
  Layers: 'Icon',
  Play: 'Icon',
}));
jest.mock('@/utils/haptics', () => ({ haptics: { selection: jest.fn(), light: jest.fn() } }));
jest.mock('@/features/generation/context/generation-context', () => ({
  useGenerationNodeRun: () => ({ status: 'idle' }),
  useGenerationNodeState: () => ({ isCurrentNode: false, isGenerating: false }),
}));
jest.mock('@/components/ui/design-system/native-menu', () => ({
  nativeMenusAvailable: true,
  NativeMenu: 'NativeMenu',
}));
jest.mock('@/components/ui/design-system/popover-menu', () => ({}));
jest.mock('@/features/comfy-node/components/node-display/node-display-provider', () => ({
  useNodeDisplayModel: () => mockModel,
}));

const targets = (parent: ReactTestInstance) =>
  parent.findAll(
    (node) =>
      /^run-node-(?!pin-)/.test(node.props.testID) &&
      node.props.accessibilityRole === 'button' &&
      typeof node.props.onPress === 'function',
    { deep: false },
  );

const ctx = { schema: () => null };
const tree = buildNodeTree(
  Object.fromEntries(
    Array.from({ length: 12 }, (_, i) => [
      String(i + 1),
      {
        id: String(i + 1),
        class_type: 'KSampler',
        inputs: { steps: 6 },
        _meta: { group: i < 11 ? 'Large' : 'Small' },
      },
    ]),
  ),
);
const original = {
  workflowId: 'wf',
  tree,
  ctx,
  groups: nodeGroups(tree),
  pins: [] as string[],
  flat: flattenTree(tree),
  subgraphs: indexSubgraphs(tree),
  titleOf: (id: string) => id,
  bypassOf: () => undefined,
  bypassKey: () => null,
};

let mockModel = original;
afterEach(() => {
  advance(1);
  mockModel = original;
  mockReduced = false;
  jest.useRealTimers();
});

test('11-row groups move both ways, a direct switch moves the siblings, small groups and typing stay put', () => {
  let ui!: ReactTestRenderer;
  const props = { onClear: jest.fn(), onOpen: jest.fn(), bottomInset: 80 };
  const render = (query = '') => <RunNodeList {...props} query={query} />;
  act(() => {
    ui = create(render());
  });
  const list = () => ui.root.findByType('Rows' as any).props;
  const cards = () => targets(ui.root).length;
  const tap = (group: string) => act(() => ui.root.findByProps({ testID: `run-group-${group}` }).props.onPress());
  expect(cards()).toBe(0);
  tap('Large');
  expect(cards()).toBe(11);
  expect(list().itemLayoutAnimation).toBe(mockLayout);
  tap('Large');
  expect(cards()).toBe(0);
  expect(list().itemLayoutAnimation).toBe(mockLayout);
  tap('Large');
  tap('Small');
  expect(cards()).toBe(1);
  expect(list().itemLayoutAnimation).toBe(mockLayout);
  tap('Small');
  expect(list().itemLayoutAnimation).toBeUndefined();
  tap('Large');
  act(() => ui.update(render('ksampler')));
  expect(cards()).toBe(12);
  expect(list().itemLayoutAnimation).toBeUndefined();
  act(() => ui.update(render('#12')));
  expect(cards()).toBe(1);
  expect(list().itemLayoutAnimation).toBeUndefined();
  act(() => ui.root.findByProps({ testID: 'run-node-12' }).props.onPress());
  expect(props.onOpen).toHaveBeenCalledWith('12');
  act(() => ui.unmount());
});

// The two secondary loaders are selectable in the same Models group.
const harbour = buildNodeTree(
  Object.fromEntries(
    [
      [1, 'CheckpointLoaderSimple'],
      [2, 'LoraLoader'],
      [3, 'LoraLoader'],
      [4, 'CLIPTextEncode'],
      [5, 'CLIPTextEncode'],
      [6, 'CLIPTextEncodeSDXL'],
      [14, 'UNETLoader'],
      [15, 'VAELoader'],
      [16, 'DualCLIPLoader'],
      [17, 'PrimitiveStringMultiline'],
    ].map(([id, type]) => [
      id,
      { id: String(id), class_type: String(type), inputs: { text: 'sample' }, _meta: undefined },
    ]),
  ),
);

test.each([false, true])(
  'Harbour opens six real targets, switches groups and reverses in place (reduced %s)',
  (reduced) => {
    jest.useFakeTimers();
    mockReduced = reduced;
    const model = {
      ...original,
      tree: harbour,
      groups: nodeGroups(harbour),
      flat: flattenTree(harbour),
      pins: ['1', '4'],
      itemOf: (id: string) => harbour.find((item) => item.id === id),
      openMenu: jest.fn(),
      togglePin: jest.fn(),
      previewOf: () => ({ passes: [], dropped: [] }),
      captionOf: (id: string) => id,
      runAction: jest.fn(),
    };
    mockModel = model;
    const onOpen = jest.fn();
    let ui!: ReactTestRenderer;
    act(() => {
      ui = create(<RunNodeList onClear={jest.fn()} onOpen={onOpen} query="" bottomInset={80} />);
    });
    const title = (name: string) => ui.root.findByProps({ testID: 'run-group-' + name });
    const press = (name: string) => act(() => title(name).props.onPress());
    const section = (index: number) => ui.root.findAllByType(Collapsible)[index];
    const buttons = (index: number) => targets(section(index));
    const prompts = 'Prompts & guidance';
    const tapRow = (button: ReactTestInstance) => {
      const press = nativePress(button);
      const rest = press.style();
      expect(rest).toMatchObject(StyleSheet.absoluteFill);
      press.down();
      expect(press.style()).toMatchObject({
        ...StyleSheet.absoluteFill,
        backgroundColor: withOpacity(designColors.light.ink, t.opacity.pressWash),
      });
      press.up();
      act(() => {
        jest.advanceTimersByTime(150);
      });
      expect(press.style()).toEqual(rest);
    };
    try {
      const header = title('Models');
      expect(header.props.accessibilityLabel).toBe('Models');
      press('Models');
      const models = disclosure(section(0));
      models.layout(321);
      // A second layout before motion starts must still measure the full body.
      // Yoga in RN 0.86 returns zero if the measured layer re-enters a zero-height frame.
      expect(models.body()).toMatchObject({ position: 'absolute', left: 0, right: 0 });
      expect(models.height()).toBe(reduced ? 321 : 0);
      advance(1);
      expect(models.height()).toBe(321);
      expect(buttons(0).map((b) => b.props.testID)).toEqual([
        'run-node-1',
        'run-node-2',
        'run-node-3',
        'run-node-14',
        'run-node-15',
        'run-node-16',
      ]);
      // First tap every row with no SwiftUI menus. The titles are painted in a
      // separate, non-interactive layer even when there is no press target.
      buttons(0).forEach(tapRow);
      expect(onOpen.mock.calls.flat()).toEqual(['1', '2', '3', '14', '15', '16']);

      press(prompts);
      const second = disclosure(section(1));
      second.layout(265);
      expect(models.frame.props).toMatchObject({ pointerEvents: 'none', accessibilityElementsHidden: true });
      advance(1);
      expect(models.height()).toBe(0);
      expect(second.height()).toBe(265);
      expect(second.frame.props.pointerEvents).toBe('auto');
      buttons(1).forEach(tapRow);
      expect(onOpen.mock.calls.flat().slice(6)).toEqual(['4', '5', '6', '17']);
      press('Models');
      advance(0.5);
      expect(models.height()).toBe(reduced ? 321 : 160.5);
      press('Models');
      advance(0.5);
      expect(models.height()).toBe(reduced ? 0 : 80.25);
      expect(models.frame.props.pointerEvents).toBe('none');
      press('Models');
      advance(1);
      expect(models.height()).toBe(321);
      expect(second.height()).toBe(0);
      expect(second.frame.props.pointerEvents).toBe('none');
      expect(title('Models')).toBe(header);
      expect(models.frame.props.pointerEvents).toBe('auto');
      // Pinned and unpinned rows use the same single responder and present one actions sheet.
      const first = nativePress(buttons(0)[0]);
      first.down();
      act(() => {
        jest.advanceTimersByTime(600);
      });
      first.up();
      expect(model.openMenu).toHaveBeenCalledWith('1');
      model.openMenu.mockClear();
      const menus = () => section(0).findAllByType('NativeMenu' as any);
      expect(menus()).toHaveLength(0);
      tapRow(buttons(0)[0]);
      expect(onOpen).toHaveBeenLastCalledWith('1');
      act(() => buttons(0)[0].props.onAccessibilityAction({ nativeEvent: { actionName: 'bypass' } }));
      expect(model.runAction).toHaveBeenCalledWith('1', 'bypass');
      const check = ui.root.findByProps({ testID: 'run-node-pin-1' });
      expect(check.props.accessibilityState.selected).toBe(true);
      act(() => check.props.onPress());
      expect(model.togglePin).toHaveBeenCalledWith('1');
      tapRow(buttons(0)[1]);
      expect(onOpen).toHaveBeenLastCalledWith('2');
      const third = nativePress(buttons(0)[2]);
      third.down();
      third.moveOutside();
      third.up();
      third.down();
      third.cancel();
      act(() => {
        jest.advanceTimersByTime(600);
      });
      expect(model.openMenu).not.toHaveBeenCalled();
      expect(third.style().backgroundColor).toBeUndefined();
      third.down();
      act(() => {
        jest.advanceTimersByTime(550);
      });
      third.up();
      expect(model.openMenu).toHaveBeenCalledWith('3');
      expect(menus()).toHaveLength(0);
      expect(onOpen).toHaveBeenCalledTimes(12);
      models.layout(381);
      expect(models.height()).toBe(381);
    } finally {
      act(() => ui.unmount());
    }
  },
);

test('the editor puts controls above the card press layer, leaving long press on the padding', () => {
  jest.useFakeTimers();
  const card = { state: () => undefined, openActions: jest.fn(), run: jest.fn() };
  const select = jest.fn();
  const node = { id: '2', class_type: 'LoraLoader', inputs: {}, _meta: { title: 'Style LoRA' } };
  let ui!: ReactTestRenderer;
  act(() => {
    ui = create(
      <NodeCardProvider value={card}>
        <BaseNode node={node}>
          <Pressable testID="select-lora" onPress={select} style={{ minHeight: t.height.touch }} />
        </BaseNode>
      </NodeCardProvider>,
    );
  });
  try {
    const base = ui.root.findByProps({ testID: 'node-card-2' });
    const [layer, content] = base.children as ReactTestInstance[];
    expect(layer.props.testID).toBe('node-card-press-2');
    expect(content.props.pointerEvents).toBe('box-none');
    const field = nativePress(content.findByProps({ testID: 'select-lora' }));
    field.down();
    field.up();
    expect(select).toHaveBeenCalledTimes(1);
    expect(card.openActions).not.toHaveBeenCalled();
    const background = nativePress(layer);
    expect(background.style()).toMatchObject(StyleSheet.absoluteFill);
    background.down();
    act(() => {
      jest.advanceTimersByTime(550);
    });
    background.up();
    expect(card.openActions).toHaveBeenCalledWith('2', expect.anything());
    expect(select).toHaveBeenCalledTimes(1);
  } finally {
    act(() => ui.unmount());
  }
});

test.each([false, true])(
  'pinning and unpinning in Second Pass holds the next prompt in place (reduced %s)',
  (reduced) => {
    jest.useFakeTimers();
    mockReduced = reduced;
    let ui!: ReactTestRenderer;
    const onOpen = jest.fn();
    const nodes = buildNodeTree(
      Object.fromEntries(
        [
          ['1', 'Prompt'],
          ['30:1', 'Second Pass'],
          ['30:6', 'Second Pass Prompt'],
          ['30:7', 'Pass LoRA'],
        ].map(([id, title]) => [id, { id, class_type: 'KSampler', inputs: { steps: 10 }, _meta: { title } }]),
      ),
    );
    const flat = flattenTree(nodes);
    const openMenu = jest.fn();
    const model = {
      ...original,
      tree: nodes,
      groups: nodeGroups(nodes),
      subgraphs: indexSubgraphs(nodes),
      flat,
      togglePin: jest.fn(),
      openMenu,
      pins: ['1'],
      titleOf: (id: string) => id,
      itemOf: (id: string) => flat.find(({ item }) => item.id === id)?.item,
    };
    mockModel = model;
    const position = createNodeListPosition();
    const element = (bottomInset = 80) => (
      <RunNodeList position={position} query="" onOpen={onOpen} onClear={jest.fn()} bottomInset={bottomInset} />
    );
    const scrollToOffset = jest.fn();
    act(() => {
      ui = create(element(), {
        createNodeMock: (node) => (node.type === 'Rows' ? { scrollToOffset } : null),
      });
    });
    const row = (id: string) => ui.root.findByProps({ testID: id });
    const list = () => ui.root.findByType('Rows' as any).props;
    act(() => row('run-group-30').props.onPress());
    advance(1);
    act(() => {
      list().onScroll({ nativeEvent: { contentOffset: { y: 190 } } });

      row('run-node-30:6').props.onLongPress();
    });
    expect(openMenu.mock.calls.at(-1)?.[0]).toBe('30:6');
    const originalRow = row('run-node-30:7');
    const mark = row('node-pin-fill-30:6');
    const target = row('run-node-pin-30:6');
    expect(mark.props.animate.opacity).toBe(0);
    const entries = list().data;
    scrollToOffset.mockClear();
    for (const checked of [true, false]) {
      act(() => target.props.onPress());
      expect(model.togglePin).toHaveBeenLastCalledWith('30:6');
      mockModel = { ...model, pins: checked ? ['30:6', '1'] : ['1'] };
      act(() => ui.update(element(checked ? 132 : 80)));
      expect(list().data).toBe(entries);
      expect(list().itemLayoutAnimation).toBeUndefined();
      expect(row('run-node-pin-30:6')).toBe(target);
      expect(target.props.accessibilityState.selected).toBe(checked);
      expect(row('node-pin-fill-30:6')).toBe(mark);
      expect(mark.props.animate.opacity).toBe(checked ? 1 : 0);
      expect(mark.props.transition.duration).toBe(reduced ? 0 : t.motion.fast);
      if (reduced) expect(mark.props.animate.scale).toBe(1);
      expect(row('run-node-30:7')).toBe(originalRow);
      act(() => row('run-node-30:7').props.onPress());
      expect(onOpen).toHaveBeenLastCalledWith('30:7');
      expect(scrollToOffset).not.toHaveBeenCalled();
    }
    act(() => ui.unmount());
    // Close the panel and reopen it in the same workflow.
    act(() => {
      ui = create(element(), { createNodeMock: (node) => (node.type === 'Rows' ? { scrollToOffset } : null) });
    });
    expect(row('run-group-30').props.accessibilityState.expanded).toBe(true);
    expect(row('run-node-pin-30:6').props.accessibilityState.selected).toBe(false);
    act(() => jest.advanceTimersByTime(32));
    expect(scrollToOffset).toHaveBeenLastCalledWith({ offset: 190, animated: false });
    act(() => ui.unmount());
  },
);
