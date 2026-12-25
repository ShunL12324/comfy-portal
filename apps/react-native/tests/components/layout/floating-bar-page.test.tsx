import { createElement, type ReactElement, type ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { FloatingBarPage, useFloatingBar, type FloatingBar } from '@/components/layout/floating-bar-page';
import { designTokens as t } from '@/constants/design-tokens';
import { FloatingInsetsProvider } from '@/hooks/use-floating-insets';

let mockInsets = { top: 59, bottom: 34, left: 0, right: 0 };
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => mockInsets,
}));
jest.mock('@/components/ui/design-system/edge-fade', () => ({ EdgeFade: 'Fade' }));
jest.mock('@/components/ui/design-system/primitives', () => ({ useDesign: () => ({ paper: '#fff' }) }));

describe('useFloatingBar', () => {
  function read(wrap?: (child: ReactElement) => ReactNode) {
    let value: FloatingBar | undefined;
    function Probe() {
      value = useFloatingBar();
      return null;
    }
    act(() => {
      const probe = createElement(Probe);
      create((wrap ? wrap(probe) : probe) as ReactElement);
    });
    return value!;
  }

  it('pads content below the bar and clear of the home indicator', () => {
    const bar = read();
    expect(bar.floating).toEqual({ top: 0, bottom: 0 });
    expect(bar.insets).toEqual({ top: t.navigation.contentGap, bottom: 34 });
  });

  it('clears the live bar where it floats', () => {
    const bar = read((child) => createElement(FloatingInsetsProvider, { value: { top: 0, bottom: 96 } }, child));
    expect(bar.insets).toEqual({ top: t.navigation.contentGap, bottom: 96 });
  });

  it.each([
    { top: 59, bottom: 34, left: 0, right: 0 },
    { top: 0, bottom: 21, left: 59, right: 59 },
    { top: 0, bottom: 0, left: 0, right: 0 },
  ])('uses a continuous surface and spends each system edge only once (%j)', (safe) => {
    mockInsets = safe;
    const frame = read();
    let tree!: ReactTestRenderer;
    act(() => {
      tree = create(
        <FloatingBarPage frame={frame} bar={null}>
          {null}
        </FloatingBarPage>,
      );
    });
    const edges = { paddingLeft: safe.left, paddingRight: safe.right };
    const header = tree.root.findByProps({ testID: 'page-header' }).props.style;
    const content = tree.root.findByProps({ testID: 'page-content' }).props.style;
    expect(header).toMatchObject({ ...edges, paddingTop: safe.top });
    expect(content).toMatchObject({ ...edges, overflow: 'hidden' });
    expect(content.paddingTop).toBeUndefined();
    expect(content.paddingBottom).toBeUndefined();
    expect(content.borderTopRightRadius).toBeUndefined();
    expect(frame.insets).toEqual({ top: t.navigation.contentGap, bottom: safe.bottom });
    const guards = tree.root.findAllByProps({ testID: 'page-home-indicator' });
    if (safe.bottom) {
      expect(guards[0].props.pointerEvents).toBe('none');
      expect(guards[0].props.style.height).toBe(safe.bottom);
    } else expect(guards).toHaveLength(0);
    act(() => tree.unmount());
  });

  it('leaves the indicator backdrop to an active floating bar', () => {
    mockInsets = { top: 59, bottom: 34, left: 0, right: 0 };
    const frame = read((child) => (
      <FloatingInsetsProvider value={{ top: 0, bottom: 96 }}>{child}</FloatingInsetsProvider>
    ));
    let tree!: ReactTestRenderer;
    act(() => {
      tree = create(
        <FloatingBarPage frame={frame} bar={null}>
          {null}
        </FloatingBarPage>,
      );
    });
    expect(tree.root.findAllByProps({ testID: 'page-home-indicator' })).toHaveLength(0);
    act(() => tree.unmount());
  });
});
