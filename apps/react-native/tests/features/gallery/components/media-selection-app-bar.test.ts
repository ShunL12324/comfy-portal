/**
 * The selection bar: Select All, the count, then the batch actions' ⋯ menu
 * and Done. The menu holds Share and Save, then Delete apart.
 */
import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { AppBar } from '@/components/layout/app-bar';
import { ConfirmDialog } from '@/components/self-ui/confirm-dialog';
import { ViewerOverflowMenu } from '@/features/gallery/components/media-viewer/viewer-overflow-menu';
import { MediaSelectionAppBar } from '@/features/gallery/components/media-selection-app-bar';
import { MediaSelectionMenu } from '@/features/gallery/components/media-selection-menu';
import type { MediaSelection } from '@/features/gallery/hooks/use-media-selection';
import type { MediaSelectionActions } from '@/features/gallery/hooks/use-media-selection-actions';

// Stand-ins that keep their props, so the test reads labels and disabled states off them.
jest.mock('@/components/ui/design-system/primitives', () => ({
  Copy: () => null,
  Title: () => null,
  useDesign: () => ({ card: '#fff', line: '#ddd', subtle: '#eee', ink: '#000', danger: '#f00' }),
}));
jest.mock('@/components/ui/design-system/bar-actions', () => ({
  BarIcon: () => null,
  BarText: () => null,
}));
jest.mock('@/features/gallery/components/media-viewer/viewer-overflow-menu', () => ({
  ViewerOverflowMenu: () => null,
}));
jest.mock('@/components/self-ui/confirm-dialog', () => ({ ConfirmDialog: () => null }));
jest.mock('@/components/layout/app-bar', () => ({ AppBar: () => null }));
jest.mock('@/constants/icons', () => new Proxy({}, { get: () => () => null }));

const selection = (selected: string[], allSelected = false): MediaSelection => ({
  active: true,
  selected,
  isSelected: (id) => selected.includes(id),
  allSelected,
  hasVisibleItems: true,
  deselect: jest.fn(),
  begin: jest.fn(),
  toggle: jest.fn(),
  toggleAll: jest.fn(),
  end: jest.fn(),
});

const actions = (overrides: Partial<MediaSelectionActions> = {}): MediaSelectionActions => ({
  canShare: true,
  busy: null,
  run: jest.fn(),
  confirming: null,
  deleteError: undefined,
  confirmDelete: jest.fn(async () => {}),
  closeConfirm: jest.fn(),
  ...overrides,
});

function render(element: ReturnType<typeof createElement>) {
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(element);
  });
  return renderer;
}

describe('MediaSelectionAppBar', () => {
  function bar(current: MediaSelection, overrides?: Partial<MediaSelectionActions>) {
    const renderer = render(
      createElement(MediaSelectionAppBar, { title: 'Gallery', selection: current, actions: actions(overrides) }),
    );
    const props = renderer.root.findByType(AppBar as any).props;
    const [menu, done] = props.rightElement ? [].concat(props.rightElement.props.children) : [];
    return {
      renderer,
      title: props.title as string,
      leading: props.leadingElement?.props,
      menu: (menu as any)?.props,
      done: (done as any)?.props,
      idle: props.rightElement,
    };
  }

  test('Select All, the count, then ⋯ and Done while selecting', () => {
    const current = selection([]);
    const { title, leading, menu, done } = bar(current);
    expect(title).toBe('0 selected');
    expect(leading).toMatchObject({ children: 'Select all', disabled: false });
    expect(menu).toMatchObject({ selection: current });
    expect(done).toMatchObject({ children: 'Done', strong: true, disabled: false });
  });

  test('Select All turns into Deselect All once everything is selected', () => {
    const current = selection(['a', 'b'], true);
    const { title, leading } = bar(current);
    expect(title).toBe('2 selected');
    expect(leading.children).toBe('Deselect all');
    leading.onPress();
    expect(current.toggleAll).toHaveBeenCalled();
  });

  test('Done ends selection, and waits for a save to finish', () => {
    const current = selection(['a']);
    bar(current).done.onPress();
    expect(current.end).toHaveBeenCalled();
    expect(bar(selection(['a']), { busy: 'save' }).done.disabled).toBe(true);
  });

  test('outside selection mode it is the plain bar with its own trailing content', () => {
    const { renderer, title, leading, idle } = bar({ ...selection([]), active: false });
    expect(renderer.root.findByType(AppBar).props.showBack).toBe(true);
    expect(title).toBe('Gallery');
    expect(leading).toBeUndefined();
    expect(idle).toBeUndefined();
  });

  test('History retains a compact heading and the full workflow name for speech, with a single exit', () => {
    const subtitle = 'Cabin SD1.5 base, second pass, preset 12';
    const current = { ...selection([]), active: false };
    const back = jest.fn();
    const page = (active: boolean) =>
      createElement(MediaSelectionAppBar, {
        title: 'History',
        subtitle,
        onBack: back,
        layout: 'regular',
        selection: { ...current, active },
        actions: actions(),
      });
    const renderer = render(page(false));
    const bar = () => renderer.root.findByType(AppBar).props;
    expect(bar().showBack).toBe(true);
    expect(bar().onBack).toBe(back);
    expect(bar().titleElement.props).toMatchObject({
      children: 'History',
      compact: true,
      accessibilityRole: 'header',
      accessibilityLabel: 'History, ' + subtitle,
      numberOfLines: 1,
    });
    act(() => renderer.update(page(true)));
    expect(bar().showBack).toBeFalsy();
    const done = bar().rightElement.props.children[1];
    expect(done.props.children).toBe('Done');
    act(() => done.props.onPress());
    expect(current.end).toHaveBeenCalledTimes(1);
    act(() => renderer.update(page(false)));
    expect(bar().showBack).toBe(true);
    expect(bar().onBack).toBe(back);
    act(() => renderer.unmount());
  });

  test('compact selection keeps the count between both actions and speaks the complete title', () => {
    const current = selection(['a', 'b', 'c', 'd'], true);
    const renderer = render(
      createElement(MediaSelectionAppBar, {
        title: 'History',
        layout: 'count',
        selection: current,
        actions: actions(),
      }),
    );
    const { leadingElement, titleElement, rightElement } = renderer.root.findByType(AppBar).props;
    expect(leadingElement.props.children).toBe('Deselect all');
    expect(titleElement.props).toMatchObject({
      accessibilityLabel: '4 selected',
      accessibilityRole: 'header',
      children: 4,
    });
    expect(rightElement.props.children[1].props.children).toBe('Done');
    act(() => renderer.unmount());
  });

  test('large text puts Select on its own line and leaves History with a single Back and search', () => {
    const back = jest.fn();
    const select = createElement('Select');
    const renderer = render(
      createElement(MediaSelectionAppBar, {
        title: 'History',
        subtitle: 'Harbour',
        layout: 'stacked',
        onBack: back,
        onSearch: jest.fn(),
        idleRightElement: select,
        selection: { ...selection([]), active: false },
        actions: actions(),
      }),
    );
    const { titleElement, rightElement, bottomElement } = renderer.root.findByType(AppBar).props;
    expect(titleElement.props.accessibilityLabel).toBe('History, Harbour');
    expect(rightElement.props.children[0].props.label).toEqual('Search works');
    expect(bottomElement.props.children).toBe(select);
    act(() => renderer.unmount());
  });

  test('large text keeps the title, Done and a separate row for the two batch controls', () => {
    const current = selection(['a', 'b'], true);
    const renderer = render(
      createElement(MediaSelectionAppBar, {
        title: 'History',
        layout: 'stacked',
        selection: current,
        actions: actions(),
      }),
    );
    const { leadingElement, titleElement, rightElement, bottomElement } = renderer.root.findByType(AppBar).props;
    expect(leadingElement).toBeUndefined();
    expect(titleElement.props.children).toBe('2 selected');
    expect(rightElement.props.children[1].props.children).toBe('Done');
    const [toggle, menu] = bottomElement.props.children;
    expect(menu.props.selection).toBe(current);
    act(() => toggle.props.onPress());
    expect(current.toggleAll).toHaveBeenCalledTimes(1);
    act(() => renderer.unmount());
  });

  test('Delete confirms once for the whole selection', () => {
    const { renderer } = bar(selection(['a', 'b']), { confirming: 2 });
    expect(renderer.root.findByType(ConfirmDialog as any).props).toMatchObject({
      isOpen: true,
      destructive: true,
      title: 'Delete 2 items?',
      confirmText: 'Delete 2 items',
    });
  });

  test('the confirmation stays mounted, closed, outside selection mode', () => {
    const { renderer } = bar({ ...selection([]), active: false });
    expect(renderer.root.findByType(ConfirmDialog as any).props.isOpen).toBe(false);
  });
});

describe('A single selection sheet on all platforms', () => {
  test.each([
    [0, true, null, []],
    [1, true, null, ['save', 'share', 'delete']],
    [1, false, null, ['save', 'delete']],
    [2, true, null, ['save', 'delete']],
    [1, true, 'save', ['save', 'share', 'delete']],
  ] as const)(
    'publishes only available actions for %d selected, share %s, busy %s',
    (count, canShare, busy, allowed) => {
      const values = selection(['a', 'b'].slice(0, count));
      const calls = actions({ canShare, busy });
      const renderer = render(createElement(MediaSelectionMenu, { selection: values, actions: calls }));
      const menu = renderer.root.findByType(ViewerOverflowMenu).props;
      expect(menu.disabled).toBe(!count || !!busy);
      expect(menu.entries.map(({ key }: { key: string }) => key)).toEqual(allowed);
      expect(menu.subject).toBe(JSON.stringify(values.selected));
      if (count) {
        expect(menu.entries.at(-1)).toMatchObject({ destructive: true, key: 'delete' });
        expect(menu.label).toBe('More actions for ' + count + (count === 1 ? ' item' : ' items'));
      }
      for (const key of ['save', 'share', 'edit', 'delete']) menu.onSelect(key);
      expect(calls.run).toHaveBeenCalledTimes(busy ? 0 : allowed.length);
      if (!busy) for (const action of allowed) expect(calls.run).toHaveBeenCalledWith(action);
      act(() => renderer.unmount());
    },
  );
  test('a different selection of the same size unmounts the old sheet', () => {
    const page = (id: string) => createElement(MediaSelectionMenu, { selection: selection([id]), actions: actions() });
    const view = render(page('a'));
    const menu = () => view.root.findByType(ViewerOverflowMenu);
    const old = menu();
    act(() => view.update(page('b')));
    expect(menu()).not.toBe(old);
    act(() => view.unmount());
  });
});
