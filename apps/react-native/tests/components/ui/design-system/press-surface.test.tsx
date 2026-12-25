import { StyleSheet } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { PressSurface } from '@/components/ui/design-system/press-surface';
import { Pressable } from '@/components/ui/pressable';
import { designTokens as t } from '@/constants/design-tokens';

jest.mock('@/components/ui/pressable', () => ({ Pressable: 'Pressable' }));
jest.mock('@/components/ui/design-system/transition-view', () => ({ TransitionView: 'Transition' }));
jest.mock('@/components/ui/design-system/primitives', () => ({
  useDesign: () => jest.requireActual('@/constants/design-tokens').designColors.light,
}));
jest.mock('@/components/ui/design-system/use-motion-reduced', () => ({ useMotionReduced: () => true }));

function mount(feedback: 'row' | 'wash' | 'media', radius?: number) {
  let tree!: ReactTestRenderer;
  const onPress = jest.fn();
  act(() => {
    tree = create(
      <PressSurface feedback={feedback} radius={radius} onPress={onPress} style={{ minHeight: t.height.action }} />,
    );
  });
  const button = tree.root.findByType(Pressable);
  const bounds = () => StyleSheet.flatten(button.props.style);
  const wash = () => tree.root.findByProps({ testID: 'press-wash' }).props;
  expect(tree.root.findAllByProps({ testID: 'press-wash' })).toHaveLength(0);
  const rest = bounds();
  act(() => button.props.onPressIn());
  expect(bounds()).toEqual(rest);
  return { tree, button, rest, onPress, wash };
}

test('standalone rows keep the full hit area around a rounded wash between separators', () => {
  const { tree, button, rest, onPress, wash } = mount('row');
  expect(rest).toMatchObject({ minHeight: t.height.action, paddingHorizontal: t.layout.related });
  expect(StyleSheet.flatten(wash().style)).toMatchObject({
    left: 0,
    right: 0,
    top: t.layout.label,
    bottom: t.layout.label,
    borderRadius: t.radius.control,
  });
  expect(rest.paddingVertical).toBeGreaterThan(StyleSheet.flatten(wash().style).top);
  expect(wash()).toMatchObject({ pointerEvents: 'none', animate: { opacity: t.opacity.pressWash } });
  act(() => button.props.onPressOut());
  expect(wash()).toMatchObject({ transition: { duration: 0 }, animate: { opacity: 0 } });
  expect(onPress).not.toHaveBeenCalled();
  act(() => button.props.onPress());
  expect(onPress).toHaveBeenCalledTimes(1);
  act(() => tree.unmount());
});

test.each([undefined, t.radius.pill])('groups and icons own their shape and padding (%s)', (radius) => {
  const { tree, rest, wash } = mount('wash', radius);
  expect(rest.paddingHorizontal).toBeUndefined();
  expect(StyleSheet.flatten(wash().style)).toMatchObject({
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    borderRadius: radius ?? 0,
  });
  act(() => tree.unmount());
});

test('a photo still draws an inner edge with no tint or row padding', () => {
  const { tree, rest } = mount('media', t.radius.small);
  expect(rest.paddingHorizontal).toBeUndefined();
  expect(tree.root.findAllByProps({ testID: 'press-wash' })).toHaveLength(0);
  expect(tree.root.findByProps({ testID: 'press-media-edge' }).props.pointerEvents).toBe('none');
  act(() => tree.unmount());
});
