import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { View } from 'react-native';
import { ResultPager } from '@/features/generation/components/media-preview/result-pager.web';

jest.mock('react-native', () =>
  Object.create(jest.requireActual('react-native'), {
    View: { value: 'View', enumerable: true },
    ScrollView: { value: 'Scroll', enumerable: true },
  }),
);

test('split preview pages by its measured width and keeps the current result on resize', () => {
  const scrollTo = jest.fn();
  const onSelect = jest.fn();
  const onPreview = jest.fn();
  const ui = (index: number, snap = false, resultsKey = 'first') => (
    <ResultPager index={index} resultsKey={resultsKey} snap={snap} onSelect={onSelect} onPreview={onPreview}>
      {[0, 1, 2].map((i) => (
        <View key={i} />
      ))}
    </ResultPager>
  );
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(ui(0), { createNodeMock: () => ({ scrollTo }) });
  });
  const panel = () => tree.root.findByProps({ testID: 'run-results-pager' }).props;
  const width = (value: number) => act(() => panel().onLayout({ nativeEvent: { layout: { width: value } } }));
  const scroll = (x: number) =>
    act(() => tree.root.findByType('Scroll' as any).props.onScroll({ nativeEvent: { contentOffset: { x } } }));
  width(387);
  act(() => tree.update(ui(2)));
  expect(scrollTo).toHaveBeenLastCalledWith({ x: 774, animated: true });
  scroll(387 * 0.22);
  expect(onPreview).not.toHaveBeenCalled();
  scroll(387 * 0.6247);
  scroll(387 * 0.8);
  expect(onPreview.mock.calls).toEqual([[1]]);
  scroll(387);
  expect(onSelect).not.toHaveBeenCalled();
  act(() => tree.update(ui(2, true)));
  expect(scrollTo).toHaveBeenLastCalledWith({ x: 774, animated: false });
  scroll(774);
  expect(onSelect).toHaveBeenLastCalledWith(2);
  width(240);
  expect(scrollTo).toHaveBeenLastCalledWith({ x: 480, animated: false });
  act(() => panel().onPointerDown());
  scroll(240);
  expect(onSelect).toHaveBeenLastCalledWith(1);
  act(() => tree.update(ui(0, false, 'second')));
  expect(scrollTo).toHaveBeenLastCalledWith({ x: 0, animated: false });
  act(() => tree.update(ui(1, false, 'second')));
  scroll(240 * 0.62);
  scrollTo.mockClear();
  act(() => panel().onPointerDown());
  act(() => tree.update(ui(0, false, 'second')));
  scroll(240 * 0.32);
  expect(onPreview).toHaveBeenLastCalledWith(0);
  expect(scrollTo).not.toHaveBeenCalled();
  scroll(0);
  expect(onSelect).toHaveBeenLastCalledWith(0);
  act(() => tree.unmount());
});
