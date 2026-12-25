/**
 * A centred title stays on
 * the bar's centre line however wide each side is.
 */
import { createElement, type ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { Platform, StyleSheet, Text, View } from 'react-native';

import { AppBar } from '@/components/layout/app-bar';
import { appBarHeight } from '@/components/ui/design-system/touch';
import { designColors, designTokens as t } from '@/constants/design-tokens';

const mockRouter = { back: jest.fn(), canGoBack: jest.fn(), replace: jest.fn() };
jest.mock('expo-router', () => ({ useRouter: () => mockRouter }));
jest.mock('@/components/ui/design-system/primitives', () => {
  const { Text: RNText } = jest.requireActual('react-native');
  const h = jest.requireActual('react').createElement;
  return {
    Action: () => null,
    AppBarActionProvider: ({ children }: { children: ReactNode }) => children,
    Copy: (props: object) => h(RNText, props),
    useDesign: () => jest.requireActual('@/constants/design-tokens').designColors.light,
  };
});
jest.mock('@/components/ui/heading', () => {
  const { Text: RNText } = jest.requireActual('react-native');
  const h = jest.requireActual('react').createElement;
  return { Heading: (props: object) => h(RNText, { ...props, testID: 'app-bar-title' }) };
});
jest.mock('@/components/ui/design-system/bar-actions', () => ({
  BarIcon: () => null,
}));
jest.mock('@/components/ui/design-system/glass-surface', () => {
  const { View: RNView } = jest.requireActual('react-native');
  const h = jest.requireActual('react').createElement;
  return {
    GlassGroup: (props: object) => h(RNView, props),
  };
});
jest.mock('@/constants/icons', () => new Proxy({}, { get: () => () => null }));

function render(props: Parameters<typeof AppBar>[0]) {
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(createElement(AppBar, props));
  });
  return renderer;
}

const titleStyle = (renderer: ReactTestRenderer) =>
  StyleSheet.flatten(renderer.root.findByProps({ testID: 'app-bar-title' }).props.style);

/** The box the title centres in: the title's nearest View. */
const titleBox = (renderer: ReactTestRenderer) => {
  let node = renderer.root.findByProps({ testID: 'app-bar-title' }).parent;
  while (node && node.type !== View) node = node.parent;
  return StyleSheet.flatten(node!.props.style);
};

const platform = Platform.OS;

afterEach(() => {
  jest.clearAllMocks();
  Platform.OS = platform;
});

describe('AppBar title', () => {
  it.each([
    ['a pushed page', { title: 'Keys & tokens', showBack: true }],
    ['a library page', { title: 'Connections', showBack: true }],
    ['a modal index with no leading control', { title: 'Settings', centerTitle: true }],
  ])('uses the navigation heading on %s', (_, props) => {
    const style = titleStyle(render(props));
    expect(style.fontSize).toBe(t.type.heading);
    expect(style.lineHeight).toBe(t.leading.heading);
  });

  it('centres after Back on iOS, as its navigation bar does', () => {
    Platform.OS = 'ios';
    expect(titleBox(render({ title: 'Setup', showBack: true })).alignItems).toBe('center');
  });

  it("leads after Back on Android, as Material's top bar does", () => {
    Platform.OS = 'android';
    expect(titleBox(render({ title: 'Setup', showBack: true })).alignItems).toBe('flex-start');
  });

  it('centres between Back and one action of the same width', () => {
    const renderer = render({
      title: 'Connections',
      showBack: true,
      centerTitle: true,
      rightElement: createElement(Text, null, '+'),
    });
    act(() => {
      renderer.root
        .findByProps({ testID: 'app-bar-trailing' })
        .props.onLayout({ nativeEvent: { layout: { width: t.height.touch } } });
    });
    const box = titleBox(renderer);
    expect(box.alignItems).toBe('center');
    expect(box.marginLeft).toBe(0);
    expect(box.marginRight).toBe(0);
  });

  it('balances trailing controls with no leading one, so the title sits on the centre line', () => {
    // A modal index with only trailing controls.
    const renderer = render({ title: 'Settings', centerTitle: true, rightElement: createElement(Text, null, 'x') });
    act(() => {
      renderer.root
        .findByProps({ testID: 'app-bar-trailing' })
        .props.onLayout({ nativeEvent: { layout: { width: 96 } } });
    });
    const box = titleBox(renderer);
    expect(box.marginLeft).toBe(96 + t.layout.field);
    expect(box.marginRight).toBe(0);
  });

  it('balances a leading Back with nothing trailing', () => {
    const box = titleBox(render({ title: 'Choose', showBack: true, centerTitle: true }));
    expect(box.marginRight).toBe(t.height.touch + t.layout.field);
    expect(box.marginLeft).toBe(0);
  });
});

it('uses light paper and matching ink for the leading display title in light mode', () => {
  const page = render({ title: 'Settings', centerTitle: false });
  expect(titleStyle(page)).toMatchObject({ fontSize: t.type.display, color: designColors.light.ink });
  expect(page.root.findByProps({ testID: 'app-bar' }).props.style.backgroundColor).toBe(designColors.light.paper);
});

it('gives an unstacked deep link a route out and retains a normal back history', () => {
  const page = render({ title: 'Server', showBack: true });
  const goBack = page.root.findByProps({ testID: 'app-bar-back' }).props.onPress;
  mockRouter.canGoBack.mockReturnValueOnce(false).mockReturnValueOnce(true);
  goBack();
  expect(mockRouter.replace).toHaveBeenCalledWith('/');
  expect(mockRouter.back).not.toHaveBeenCalled();
  goBack();
  expect(mockRouter.back).toHaveBeenCalledTimes(1);
});

it('bounds both Agent lines between Back and the menu while preserving the full spoken names', () => {
  const title = 'Restore the previous workflow and compare the changes to its reference image';
  const subtitle = 'Studio · Singapore · Workstation with a particularly long server name';
  const onBack = jest.fn();
  const openMenu = jest.fn();
  const page = render({
    title,
    subtitle,
    centerTitle: false,
    showBack: true,
    onBack,
    rightElement: createElement(Text, { accessibilityLabel: 'Conversation menu', onPress: openMenu }, '…'),
  });
  expect(titleBox(page)).toMatchObject({ flex: 1, minWidth: 0, marginLeft: 0, marginRight: 0 });
  for (const [testID, label] of [
    ['app-bar-title', title],
    ['app-bar-subtitle', subtitle],
  ]) {
    const { props } = page.root.findByProps({ testID });
    expect(props).toMatchObject({ numberOfLines: 1, ellipsizeMode: 'tail', accessibilityLabel: label });
    expect(StyleSheet.flatten(props.style).maxWidth).toBe('100%');
  }
  const back = page.root.findByProps({ testID: 'app-bar-back' });
  expect(back.props.label).toBe('Go back');
  back.props.onPress();
  page.root.findByProps({ accessibilityLabel: 'Conversation menu' }).props.onPress();
  expect(onBack).toHaveBeenCalledTimes(1);
  expect(openMenu).toHaveBeenCalledTimes(1);
  act(() => page.unmount());
});

it('preserves a named back affordance on the Settings stack', () => {
  const page = render({ title: 'Settings', testID: 'settings-bar', showBack: true });
  const back = page.root.findByProps({ testID: 'settings-bar-back' });
  expect(back.props).toMatchObject({ label: 'Go back', iconSize: t.icon.hero });
  const leading = page.root.findByProps({ testID: 'settings-bar-leading' });
  expect(leading.props.style).toMatchObject({ width: t.height.touch, height: t.height.touch });
  expect(leading.parent!.props.style.marginHorizontal).toBe(-t.navigation.backOutset);
  expect(page.root.findAllByProps({ testID: 'app-bar-back' })).toHaveLength(0);
});

it.each([
  [402, 874, 52],
  [320, 655, 50],
  [844, 390, t.height.touch],
])('fits the navigation controls at %i × %i without reducing the target', (width, height, expected) => {
  const bar = appBarHeight({ width, height });
  expect(bar).toBe(expected);
  expect(bar).toBeGreaterThanOrEqual(t.height.touch);
  if (width === 402) expect(61 + bar + t.navigation.contentGap).toBe(124);
});
