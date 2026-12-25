import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { designTokens as t } from '@/constants/design-tokens';
import { MoreHorizontal } from '@/constants/icons';
import { ViewerOverflowMenu } from '@/features/gallery/components/media-viewer/viewer-overflow-menu';
import { Sheet } from '@/components/ui/design-system/overlays';

jest.mock('@/components/ui/design-system/glass', () => ({ GlassScope: 'Glass' }));
jest.mock('@/components/ui/design-system/press-surface', () => ({ PressSurface: 'Press' }));
jest.mock('@/components/ui/design-system/overlays', () => ({ Sheet: 'Sheet' }));
jest.mock('@/components/ui/design-system/primitives', () => ({ useDesign: () => ({}), Copy: 'Copy' }));
jest.mock('@/constants/icons', () => ({ MoreHorizontal: 'More' }));

test('More keeps its hit area and dispatches once after dismissal, only for the same media', () => {
  const onSelect = jest.fn();
  const onShowing = jest.fn();
  const entries = [{ key: 'details', label: 'Details', icon: MoreHorizontal }] as const;
  const render = (disabled = false, subject = 'dawn') => (
    <ViewerOverflowMenu
      entries={entries}
      title="Photo"
      subject={subject}
      disabled={disabled}
      onShowing={onShowing}
      onSelect={onSelect}
      mode="light"
    />
  );
  let ui!: ReactTestRenderer;
  act(() => {
    ui = create(render());
  });
  const button = () => ui.root.findByProps({ accessibilityLabel: 'More actions' }).props;
  const sheet = () => ui.root.findByType(Sheet).props;
  const choose = () => ui.root.findByProps({ testID: 'work-action-details' }).props.onPress();
  const size = { width: t.height.touch, height: t.height.touch };
  try {
    expect(button().style).toMatchObject({ ...size, opacity: 1 });
    act(() => button().onTouchStart());
    act(() => ui.update(render(false, 'night')));
    act(() => button().onPress());
    expect(sheet().open).toBe(false);
    act(() => button().onPress());
    expect(sheet().open).toBe(true);
    act(() => {
      choose();
      choose();
    });
    expect(onSelect).not.toHaveBeenCalled();
    expect(sheet().open).toBe(false);
    act(() => {
      sheet().onDismiss();
      sheet().onDismiss();
    });
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith('details');
    act(() => button().onPress());
    act(() => choose());
    act(() => ui.update(render(true)));
    act(() => sheet().onDismiss());
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(button().style).toMatchObject({ ...size, opacity: t.opacity.disabled });
    expect(button().onPress).toBeUndefined();
  } finally {
    act(() => ui.unmount());
  }
});
