import React from 'react';
import { StyleSheet } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { AppBar } from '@/components/layout/app-bar';
import { BarIcon } from '@/components/ui/design-system/bar-actions';
import { GlassGroup, GlassSurface } from '@/components/ui/design-system/glass';
import { DesignColorProvider } from '@/components/ui/design-system/design-context';
import { SearchField } from '@/components/ui/design-system/search-field';
import { Input, InputField } from '@/components/ui/input';
import { designColors, type DesignMode } from '@/constants/design-tokens';
import { X } from '@/constants/icons';

let mockTheme: DesignMode = 'light';
let mockSolid = false;
jest.mock('@/store/theme', () => ({ useResolvedTheme: () => mockTheme }));
jest.mock('@/hooks/use-reduce-transparency', () => ({ useReduceTransparency: () => mockSolid }));
jest.mock('expo-router', () => ({ useRouter: () => ({}) }));
jest.mock('@/components/ui/heading', () => ({ Heading: 'Heading' }));
jest.mock('@/components/self-ui/empty-state', () => ({ EmptyState: 'EmptyState' }));
jest.mock('@/components/ui/design-system/primitives', () => ({
  ...jest.requireActual('@/components/ui/design-system/design-context'),
  Action: 'Action',
  Copy: 'Copy',
  AppBarActionProvider: 'AppBarActionProvider',
}));
jest.mock('@/components/ui/design-system/press-surface', () => ({ PressSurface: 'PressSurface' }));
jest.mock('@/constants/icons', () => ({ ChevronLeft: 'Back', X: 'Close', Search: 'Magnifier', CircleX: 'Clear' }));
jest.mock('expo-glass-effect', () => ({
  isLiquidGlassAvailable: () => true,
  GlassView: 'GlassView',
  GlassContainer: 'GlassContainer',
}));
jest.mock('expo-blur', () => ({ BlurView: 'BlurView' }));
jest.mock('@/components/ui/design-system/use-motion-reduced', () => ({ useMotionReduced: () => true }));
jest.mock('react-native-reanimated', () => {
  const builder = { duration: () => builder, easing: () => builder, reduceMotion: () => builder };
  return {
    __esModule: true,
    default: { View: 'AnimatedView', createAnimatedComponent: (v: unknown) => v },
    Easing: { bezier: () => () => 0 },
    FadeInRight: builder,
    FadeOutRight: builder,
    LinearTransition: builder,
    ReduceMotion: { Never: 'never' },
    useSharedValue: (value: number) => ({ value }),
    useAnimatedStyle: () => ({}),
    useAnimatedProps: () => ({}),
  };
});

// Keep the real Input and InputField. Capture what they send to the native
// field, including any NativeWind utilities that also write the same props.
jest.mock('@/components/self-ui/adaptive-sheet-components', () => ({ SheetAwareTextInput: 'Field' }));
jest.mock('nativewind', () => ({ cssInterop: () => {} }));
jest.mock('@gluestack-ui/core/icon/creator', () => ({ PrimitiveIcon: 'Icon', UIIcon: 'Icon' }), { virtual: true });
jest.mock(
  '@gluestack-ui/core/input/creator',
  () => ({
    createInput: ({ Input }: { Input: string }) =>
      Object.assign((props: object) => jest.requireActual('react').createElement('Root', props), {
        Input,
        Slot: 'Slot',
      }),
  }),
  { virtual: true },
);
jest.mock('@gluestack-ui/utils/nativewind-utils', () => ({
  withStyleContext: (v: unknown) => v,
  useStyleContext: () => ({}),
  tva:
    ({ base }: { base: string }) =>
    ({ class: extra }: { class?: string }) =>
      [base, extra].filter(Boolean).join(' '),
}));

function page(value = '') {
  return (
    <DesignColorProvider value={designColors[mockTheme]}>
      <AppBar
        title="Environments"
        showBack
        rightElement={<BarIcon icon={X} label="Close" onPress={() => {}} />}
        bottomElement={<SearchField label="Search environments" value={value} onChange={() => {}} />}
      />
      <SearchField label="Search files" value="" onChange={() => {}} />
      <Input>
        <InputField placeholder="Name" />
      </Input>
      <GlassGroup>
        <GlassSurface>
          <></>
        </GlassSurface>
      </GlassGroup>
    </DesignColorProvider>
  );
}

let tree: ReactTestRenderer;
function hosts(name: string) {
  return tree.root.findAll((node) => String(node.type) === name);
}
beforeEach(() => {
  mockTheme = 'light';
  mockSolid = false;
  act(() => {
    tree = create(page());
  });
});
afterEach(() => {
  act(() => tree.unmount());
});

it('keeps paper bar actions flat when the body uses glass', () => {
  for (const theme of ['light', 'dark', 'light'] as const) {
    mockTheme = theme;
    act(() => tree.update(page()));
    const surfaces = hosts('GlassView');
    expect(surfaces.map((view) => view.props.colorScheme)).toEqual([theme]);
    expect(tree.root.findAllByType(BarIcon)).toHaveLength(2);
    // Expo's grouping container has no colorScheme. Only body glass may use it here.
    expect(hosts('GlassContainer')).toHaveLength(1);
    expect(hosts('GlassContainer')[0].findAllByProps({ colorScheme: 'dark' }).length).toBe(theme === 'dark' ? 1 : 0);
  }
  mockSolid = true;
  act(() => tree.update(page()));
  expect(hosts('GlassView')).toHaveLength(0);
  expect(hosts('GlassContainer')).toHaveLength(0);
});

it('keeps the placeholder, typed text and clear icon in the palette of their own field', () => {
  const original = hosts('Field')[0];
  for (const theme of ['light', 'dark', 'light'] as const) {
    mockTheme = theme;
    act(() => tree.update(page('Qw')));
    const [header, body, plain] = hosts('Field');
    expect(header).toBe(original);
    for (const [input, c] of [
      [header, designColors[theme]],
      [body, designColors[theme]],
    ] as const) {
      expect(input.props.className).not.toContain('placeholder:');
      expect(input.props.placeholderTextColor).toBe(c.muted);
      expect(StyleSheet.flatten(input.props.style).color).toBe(c.ink);
    }
    expect(plain.props.placeholderTextColor).toBe(designColors[theme].secondary);
    expect(hosts('Clear')[0].props).toMatchObject({ fill: designColors[theme].muted, color: designColors[theme].well });
    act(() => tree.update(page()));
    expect(hosts('Field')[0]).toBe(original);
    expect(hosts('Clear')).toHaveLength(0);
  }
});
