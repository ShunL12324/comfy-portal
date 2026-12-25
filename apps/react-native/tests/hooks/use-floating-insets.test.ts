import { createElement, type ReactElement, type ReactNode } from 'react';
import { act, create } from 'react-test-renderer';
import {
  contentInsets,
  indicatorInsets,
  FloatingInsetsProvider,
  useContentInsets,
  useFloatingInsets,
  type FloatingInsets,
} from '@/hooks/use-floating-insets';

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 59, bottom: 34, left: 0, right: 0 }),
}));

function read(hook: () => FloatingInsets, wrap?: (child: ReactElement) => ReactNode) {
  let value: FloatingInsets | undefined;
  function Probe() {
    value = hook();
    return null;
  }
  act(() => {
    const probe = createElement(Probe);
    create((wrap ? wrap(probe) : probe) as ReactElement);
  });
  return value;
}

describe('contentInsets', () => {
  it('keeps the safe area where nothing floats', () => {
    expect(contentInsets({ top: 59, bottom: 34 }, { top: 0, bottom: 0 })).toEqual({ top: 59, bottom: 34 });
  });

  it('clears a floating bar, which already reaches past the home indicator', () => {
    expect(contentInsets({ top: 59, bottom: 34 }, { top: 0, bottom: 102 })).toEqual({ top: 59, bottom: 102 });
  });

  it('never pads less than the safe area', () => {
    expect(contentInsets({ top: 59, bottom: 34 }, { top: 20, bottom: 10 })).toEqual({ top: 59, bottom: 34 });
  });
});

describe('useFloatingInsets', () => {
  it('is zero without a provider', () => {
    expect(read(useFloatingInsets)).toEqual({ top: 0, bottom: 0 });
  });

  it('reads what the provider reports', () => {
    const wrap = (child: ReactElement) =>
      createElement(FloatingInsetsProvider, { value: { top: 0, bottom: 90 } }, child);
    expect(read(useFloatingInsets, wrap)).toEqual({ top: 0, bottom: 90 });
    expect(read(useContentInsets, wrap)).toEqual({ top: 59, bottom: 90 });
  });

  it('falls back to the safe area for content', () => {
    expect(read(useContentInsets)).toEqual({ top: 59, bottom: 34 });
  });
});

describe('indicatorInsets', () => {
  it('keeps the scroll indicator between the bars, without iOS adding the safe area again', () => {
    expect(indicatorInsets({ top: 123, bottom: 34 })).toEqual({
      scrollIndicatorInsets: { top: 123, bottom: 34 },
      automaticallyAdjustsScrollIndicatorInsets: false,
    });
  });
});
