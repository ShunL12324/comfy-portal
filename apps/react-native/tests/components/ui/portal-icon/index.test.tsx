import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { Platform } from 'react-native';
import Svg, { Defs, Path } from 'react-native-svg';
import * as catalog from '@/constants/icons';
import { designColors, designTokens as t } from '@/constants/design-tokens';
import {
  Appearance,
  Compare,
  Continue,
  GalleryStack,
  MessageCircle,
  Queue,
  Shutter,
  Workflow,
  type PortalIcon,
} from '@/constants/icons';

let tree: ReactTestRenderer;
afterEach(() => act(() => tree.unmount()));

const icons: PortalIcon[] = [Appearance, Compare, Continue, GalleryStack, Queue, Shutter, Workflow, MessageCircle];
it.each(icons.map((Glyph) => ({ Glyph, name: Glyph.displayName })))(
  'renders $name in the 24-unit canvas at control size',
  ({ Glyph }) => {
    act(() => {
      tree = create(<Glyph size={t.icon.large} color={designColors.light.ink} testID="glyph" />);
    });
    expect(tree.root.findByType(Svg).props).toMatchObject({
      width: t.icon.large,
      height: t.icon.large,
      viewBox: '0 0 24 24',
      testID: 'glyph',
    });
    expect(tree.root.findAllByType(Path).length).toBeGreaterThan(1);
  },
);

it.each([
  { size: t.icon.control, ink: designColors.dark.ink },
  { size: t.icon.large, ink: designColors.light.ink },
])('uses only the foreground for the entire catalog at $size points', ({ size, ink }) => {
  const entries = Object.entries(catalog);
  act(() => {
    tree = create(
      <>
        {entries.map(([name, Glyph]) => (
          <Glyph key={name} size={size} color={ink} testID={name} />
        ))}
      </>,
    );
  });
  const drawings = tree.root.findAllByType(Svg);
  expect(drawings).toHaveLength(entries.length);
  expect(tree.root.findAllByType(Defs)).toHaveLength(0);
  for (const drawing of drawings) {
    const paths = drawing.findAllByType(Path);
    const paint = paths.map(({ props }) => (props.stroke === 'none' ? props.fill : props.stroke));
    expect([...new Set(paint)]).toEqual([ink]);
    const tones = paths.map(({ props }) => props.opacity ?? 1);
    expect(tones).toContain(1);
    expect(tones.every((opacity) => opacity === 1 || opacity === 0.16)).toBe(true);
  }
});

it('takes the queue face from each button, including inverted and destructive surfaces', () => {
  const inks = [designColors.light.onSolid, designColors.dark.onSolid, designColors.dark.danger];
  act(() => {
    tree = create(
      <>
        {inks.map((ink) => (
          <Queue key={ink} size={t.icon.large} color={ink} />
        ))}
      </>,
    );
  });
  const faces = tree.root.findAllByType(Svg).map((drawing) =>
    drawing
      .findAllByType(Path)
      .filter(({ props }) => props.opacity === 0.16)
      .map(({ props }) => props.fill),
  );
  expect(faces).toEqual(inks.map((ink) => [ink]));
});

it.each(['light', 'dark'] as const)(
  'resolves the %s toast foreground from the last style, retaining explicit overrides',
  (theme) => {
    const colors = designColors[theme];
    const style = [
      { color: colors.ink, opacity: 1 },
      { color: colors.danger, opacity: 1 },
    ];
    act(() => {
      tree = create(<MessageCircle size={t.icon.control} style={style} />);
    });
    const strokes = () => tree.root.findAllByType(Path).map(({ props }) => props.stroke);
    expect(strokes()).toContain(colors.danger);
    act(() => tree.update(<MessageCircle size={t.icon.control} style={style} color={colors.secondary} />));
    expect(strokes()).toContain(colors.secondary);
  },
);

it('keeps the web dropdown chevron at its requested size alongside a long connection name', () => {
  const os = Platform.OS;
  const { ChevronDown } = catalog;
  try {
    Platform.OS = 'web';
    const size = t.icon.small;
    const color = designColors.light.secondary;
    const style = [{ color, opacity: 1 }];
    act(() => {
      tree = create(<ChevronDown size={size} style={style} />);
    });
    const svg = () => tree.root.findByType(Svg).props;
    expect(svg()).toMatchObject({ width: size, height: size, color, style: { flexShrink: 0, opacity: 1 } });
    act(() => tree.update(<ChevronDown size={size} style={{ flexShrink: 1 }} />));
    expect(svg().style.flexShrink).toBe(1);
  } finally {
    Platform.OS = os;
  }
});
