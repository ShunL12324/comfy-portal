import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { StyleSheet, View } from 'react-native';
import { Action, Copy } from '@/components/ui/design-system/primitives';
import { EmptyState } from '@/components/self-ui/empty-state';
import { GalleryPickerSheet } from '@/features/ai-assistant/components/agent-chat/gallery-picker-sheet';
import { PressSurface } from '@/components/ui/design-system/press-surface';
import { SelectionMotion } from '@/components/ui/design-system/interaction-motion';
import type { MediaAsset } from '@/features/gallery/stores/media-store';
import { designColors, designTokens as t, type DesignMode } from '@/constants/design-tokens';
import { Check } from '@/constants/icons';

let mockAssets: MediaAsset[];
let mockMode: DesignMode;
jest.mock('@/features/gallery/stores/media-store', () => ({
  useMediaStore: (read: (state: { assets: MediaAsset[] }) => unknown) => read({ assets: mockAssets }),
}));
jest.mock('@/components/ui/design-system/overlays', () => ({ Sheet: 'Sheet', SheetActions: 'SheetActions' }));
jest.mock('@/components/ui/design-system/primitives', () => ({
  Action: 'Action',
  Copy: 'Copy',
  useDesign: () => jest.requireActual('@/constants/design-tokens').designColors[mockMode],
}));
jest.mock('@/components/ui/design-system/press-surface', () => ({ PressSurface: 'PressSurface' }));
jest.mock('@/components/ui/design-system/interaction-motion', () => ({ SelectionMotion: 'SelectionMotion' }));
jest.mock('@/components/self-ui/empty-state', () => ({ EmptyState: (props: any) => props.action ?? null }));
jest.mock('@/constants/icons', () => ({ Check: 'Check', PlayCircle: 'PlayCircle', ImageIcon: 'Image' }));
jest.mock('@/features/gallery/hooks/use-video-still', () => ({ useVideoStill: () => undefined }));
jest.mock('@/features/gallery/components/media-viewer/media-aspect', () => ({}));
jest.mock('expo-image', () => ({ Image: 'Image' }));
jest.mock('expo-video', () => ({}));

function sample(id: string, kind: MediaAsset['kind'] = 'image'): MediaAsset {
  return {
    id,
    path: 'file:///' + id,
    kind,
    serverId: 'server',
    workflowId: 'workflow',
    metadata: { timestamp: '', originalUrl: '', producedBy: { workflowName: 'Portrait' } },
  };
}
const onPick = jest.fn();
const onClose = jest.fn();
let tree: ReactTestRenderer | undefined;
function render(limit: number, open = true) {
  const sheet = <GalleryPickerSheet open={open} limit={limit} onPick={onPick} onClose={onClose} />;
  act(() => {
    if (tree) tree.update(sheet);
    else tree = create(sheet);
  });
}
const tiles = () => tree!.root.findAllByType(PressSurface);
const commit = () => tree!.root.findByType(Action).props;
const toggle = (index: number) => {
  act(() => tiles()[index].props.onPress());
};
beforeEach(() => {
  mockMode = 'light';
  mockAssets = [sample('a'), sample('clip', 'video'), sample('b'), sample('c'), sample('d'), sample('e')];
});
afterEach(() => {
  act(() => tree?.unmount());
  tree = undefined;
  jest.clearAllMocks();
});

test('the sheet lays out four equal cells per row, including the partial final row, and distinguishes same-name images', () => {
  render(6);
  const rows = tree!.root.findAllByType(View).filter((node) => node.props.style?.flexDirection === 'row');
  expect(rows).toHaveLength(2);
  for (const row of rows) {
    expect(row.props.style.gap).toBe(t.layout.related);
    expect(row.findAllByType(View).filter((cell) => cell.props.style?.flex === 1)).toHaveLength(4);
  }
  expect(tiles()).toHaveLength(5);
  tiles().forEach((tile, index) => {
    expect(tile.props.accessibilityLabel).toBe(`Select image, Portrait, Item ${index + 1} of 5`);
  });
  expect(rows[1].findAllByType(PressSurface)).toHaveLength(1);
});

test.each(['light', 'dark'] as const)('a selected image has a contrasting rim and check on a %s sheet', (mode) => {
  mockMode = mode;
  const c = designColors[mode];
  render(2);
  toggle(0);
  const [selected, other] = tiles();
  expect(selected.props.accessibilityLabel).toBe('Deselect image, Portrait, Item 1 of 5');
  expect(selected.props.accessibilityState.selected).toBe(true);
  const check = selected.findByType(Copy);
  expect(check.props.children).toBe(1);
  expect(check.props.style.color).toBe(c.onSolid);
  expect(StyleSheet.flatten(check.parent!.props.style)).toMatchObject({
    backgroundColor: c.solid,
    borderColor: c.onSolid,
  });
  const edges = selected.findAllByType(View).map(({ props }) => StyleSheet.flatten(props.style));
  expect(edges).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ borderColor: c.solid, borderWidth: 2 }),
      expect.objectContaining({ borderColor: c.onSolid, borderWidth: 1, flex: 1 }),
    ]),
  );
  expect(other.findAllByType(Check)).toHaveLength(0);
});

test('only remaining slots can be selected, and a smaller limit cannot revive old choices or attach twice', () => {
  render(2);
  expect(commit()).toMatchObject({ disabled: true, children: 'Attach', label: 'Attach, no images selected' });
  toggle(0);
  expect(commit()).toMatchObject({ disabled: false, children: 'Attach 1 image', label: 'Attach 1 image' });
  const lateThird = tiles()[2].props.onPress;
  toggle(1);
  expect(commit()).toMatchObject({ disabled: false, children: 'Attach 2 images', label: 'Attach 2 images' });
  const attachTwo = commit().onPress;
  expect(tiles().map((tile) => tile.props.disabled)).toEqual([false, false, true, true, true]);
  expect(tiles()[2].props.onPress).toBeUndefined();
  act(() => lateThird());
  expect(tiles()[2].props.accessibilityState.selected).toBe(false);
  render(1);
  expect(commit().children).toBe('Attach 1 image');
  act(() => attachTwo());
  expect(onPick).not.toHaveBeenCalled();
  expect(tiles()[1].props.accessibilityState.selected).toBe(false);
  render(2);
  expect(tiles()[1].props.accessibilityState.selected).toBe(false);
  toggle(0);
  expect(commit()).toMatchObject({ disabled: true, children: 'Attach' });
  act(() => tiles()[4].props.onLongPress());
  expect(commit().children).toBe('Attach 1 image');
  const press = commit().onPress;
  act(() => {
    press();
    press();
  });
  expect(onPick.mock.calls).toEqual([[[mockAssets[5]]]]);
  expect(onClose).toHaveBeenCalledTimes(1);
  render(2, false);
  render(2);
  expect(commit().disabled).toBe(true);
  toggle(1);
  act(() => commit().onPress());
  expect(onPick).toHaveBeenCalledTimes(2);
});

test('a replacement at the same path is not selected, a removed image frees a slot, and a video-only gallery stays empty', () => {
  render(1);
  toggle(0);
  const attachOriginal = commit().onPress;
  mockAssets[0] = { ...mockAssets[0], id: 'new' };
  mockAssets = [...mockAssets];
  render(1);
  act(() => attachOriginal());
  expect(onPick).not.toHaveBeenCalled();
  expect(tiles()[0].props.accessibilityState.selected).toBe(false);
  expect(commit().disabled).toBe(true);
  toggle(1);
  mockAssets = mockAssets.filter((asset) => asset.id !== 'b');
  render(1);
  expect(tiles().every((tile) => !tile.props.disabled && !tile.props.accessibilityState.selected)).toBe(true);
  toggle(1);
  render(0);
  expect(commit()).toMatchObject({ disabled: true, children: 'Attach', label: 'Attach, no images selected' });
  expect(tree!.root.findByType(Copy).props.children).toBe('Remove an attachment to add another.');
  expect(tiles().every((tile) => tile.props.disabled)).toBe(true);
  mockAssets = [sample('clip', 'video')];
  render(1);
  expect(tiles()).toHaveLength(0);
  expect(tree!.root.findByType(EmptyState).props.title).toBe('No images yet');
  expect(tree!.root.findByType(Copy).props.children).toBe('1 of 1 remaining');
  expect(commit().disabled).toBe(true);
  expect(onPick).not.toHaveBeenCalled();
});

test.each(['onPress', 'onLongPress'])(
  '%s on the second of two records sharing one URL selects and returns only its own asset',
  (gesture) => {
    const first = { ...sample('first'), path: 'https://example.test/output.png' };
    const second = { ...sample('second'), path: first.path };
    mockAssets = [first, second];
    render(1);
    expect(tree!.root.findAllByType(SelectionMotion).map(({ props }) => props.itemKey)).toEqual([first.id, second.id]);
    act(() => tiles()[1].props[gesture]());
    expect(tiles().map(({ props }) => props.accessibilityState.selected)).toEqual([false, true]);
    expect(tiles().map(({ props }) => props.disabled)).toEqual([true, false]);
    act(() => commit().onPress());
    expect(onPick).toHaveBeenCalledWith([second]);
    expect(onPick.mock.calls[0][0][0]).toBe(second);
  },
);

test('a selection follows the same record after reordering and expires on deletion even if its URL remains', () => {
  const first = { ...sample('first'), path: 'https://example.test/output.png' };
  const second = { ...sample('second'), path: first.path };
  mockAssets = [first, second];
  render(2);
  toggle(1);
  mockAssets = [{ ...second }, { ...first }];
  render(2);
  expect(tiles().map(({ props }) => props.accessibilityState.selected)).toEqual([true, false]);
  const oldAttach = commit().onPress;
  mockAssets = [first];
  render(2);
  expect(tiles()[0].props.accessibilityState.selected).toBe(false);
  expect(commit().disabled).toBe(true);
  act(() => oldAttach());
  expect(onPick).not.toHaveBeenCalled();
});

test('two independent picks use tap order, including after removing a previous pick', () => {
  render(5);
  toggle(2);
  toggle(0);
  toggle(1);
  toggle(0);
  expect(tiles()[2].props.accessibilityValue.text).toBe('Selection 1');
  expect(tiles()[1].props.accessibilityValue.text).toBe('Selection 2');
  expect(tree!.root.findAllByType(Copy)[0].props.children).toBe('3 of 5 remaining');
  act(() => commit().onPress());
  expect(onPick.mock.calls[0][0].map((file: MediaAsset) => file.id)).toEqual([
    mockAssets.filter((f) => f.kind === 'image')[2].id,
    mockAssets.filter((f) => f.kind === 'image')[1].id,
  ]);
});

test('empty Gallery preserves the receipt and disabled Attach while Photos waits for dismissal', () => {
  mockAssets = [sample('video', 'video')];
  const onPhotos = jest.fn();
  act(() => {
    tree = create(<GalleryPickerSheet open limit={6} onPhotos={onPhotos} onPick={onPick} onClose={onClose} />);
  });
  const buttons = tree!.root.findAllByType(Action);
  expect(buttons.map((button) => button.props.children)).toEqual(['Choose Photos', 'Attach']);
  expect(buttons[1].props.disabled).toBe(true);
  expect(tree!.root.findByType(Copy).props.children).toBe('6 of 6 remaining');
  expect(tree!.root.findByType(EmptyState).props).toMatchObject({ icon: 'Image', title: 'No images yet' });
  act(() => buttons[0].props.onPress());
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(onPhotos).not.toHaveBeenCalled();
  const sheet = tree!.root.findByProps({ title: 'From Gallery' });
  act(() => {
    sheet.props.onDismiss();
    sheet.props.onDismiss();
  });
  expect(onPhotos).toHaveBeenCalledTimes(1);
  expect(onPick).not.toHaveBeenCalled();
});
