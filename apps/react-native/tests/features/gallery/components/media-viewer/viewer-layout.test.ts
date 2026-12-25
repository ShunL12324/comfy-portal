import { viewerImageRect, viewerLayout } from '@/features/gallery/components/media-viewer/viewer-layout';
import { designTokens as t } from '@/constants/design-tokens';

it.each([
  [320, 568, 20, 0, 0],
  [402, 874, 62, 34, 0],
  [393, 852, 59, 34, 0],
  [844, 390, 0, 21, 59],
  [667, 375, 0, 0, 0],
  [768, 1024, 24, 21, 0],
])('keeps photo, tools and hit targets separate at %i × %i', (width, height, top, bottom, side) => {
  const bounds = { width, height };
  for (const aspect of [0.2, 0.75, 1, 1.5, 16 / 9, 4]) {
    const layout = viewerLayout(bounds, { top, bottom, left: side, right: side }, aspect);
    const photo = viewerImageRect(aspect, bounds, layout.area);
    expect(photo.width / photo.height).toBeCloseTo(aspect);
    expect(photo.x + photo.width / 2).toBeCloseTo(width / 2);
    expect(photo.y + photo.height / 2).toBeCloseTo(height / 2);
    if (layout.wings) {
      const room = photo.x - side;
      expect(room).toBeGreaterThanOrEqual(
        layout.compact ? t.height.touch + t.layout.field * 2 : 4 * t.height.touch + t.layout.field * 2,
      );
      expect(photo.height).toBeCloseTo(height);
    } else {
      expect(photo.y).toBeGreaterThanOrEqual(top + t.height.touch);
      expect(height - photo.y - photo.height).toBeGreaterThanOrEqual(bottom + t.height.action);
    }
  }
});
test('rotation uses the free space either side only when the image leaves two safe columns', () => {
  const bounds = { width: 852, height: 393 };
  const safe = { top: 0, bottom: 21, left: 59, right: 0 };
  expect(viewerLayout(bounds, safe, 0.75)).toMatchObject({ wings: true, compact: false });
  expect(viewerLayout(bounds, safe, 1.25)).toMatchObject({ wings: true, compact: true });
  expect(viewerLayout(bounds, safe, 2).wings).toBe(false);
  expect(viewerLayout(bounds, safe).wings).toBe(false);
});
