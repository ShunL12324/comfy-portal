import { createElement, useLayoutEffect } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import type { FlatList, View } from 'react-native';
import { useMediaTileRects } from '@/features/gallery/hooks/use-media-tile-rects';

const item = { uri: 'file:///a', kind: 'image' as const };
let grid: ReturnType<typeof useMediaTileRects>;
let renderer: ReactTestRenderer;
let reply: (x: number, y: number, width: number, height: number) => void;
const view = {
  measureInWindow: (cb: typeof reply) => {
    reply = cb;
  },
} as View;
const list = { measureInWindow: (cb: typeof reply) => cb(0, 0, 360, 640) };
const scroll = () => ({ getNativeScrollRef: () => list }) as unknown as FlatList<unknown>;
function Grid() {
  const current = useMediaTileRects();
  useLayoutEffect(() => {
    grid = current;
  }, [current]);
  return null;
}
beforeEach(() => {
  act(() => {
    renderer = create(createElement(Grid));
  });
  grid.listRef.current = scroll();
  grid.registerTile(item.uri, view);
});
afterEach(() => act(() => renderer.unmount()));

test('an unchanged visible tile provides the return rectangle', async () => {
  const rect = grid.getOriginRect(item);
  reply(40, 120, 100, 100);
  await expect(rect).resolves.toEqual({ x: 40, y: 120, width: 100, height: 100 });
});

test.each(['rebound', 'recycled', 'list', 'viewport'] as const)(
  'ignore a stale measurement after %s changes',
  async (change) => {
    const rect = grid.getOriginRect(item);
    if (change === 'rebound') grid.registerTile(item.uri, view);
    if (change === 'recycled') {
      grid.registerTile(item.uri, null);
      grid.registerTile('file:///b', view);
    }
    if (change === 'list') grid.listRef.current = scroll();
    if (change === 'viewport') grid.listRef.current!.getNativeScrollRef = () => null;
    reply(40, 120, 100, 100);
    await expect(rect).resolves.toBeUndefined();
  },
);

test('anchors each same-address result to its own tile and ignores a rebound during measurement', async () => {
  const other = { measureInWindow: (cb: typeof reply) => cb(155, 110, 90, 90) } as View;
  grid.registerTile('a', view);
  grid.registerTile('b', other);
  const a = grid.getOriginRect({ ...item, assetId: 'a' });
  const b = grid.getOriginRect({ ...item, assetId: 'b' });
  grid.registerTile('a', null);
  reply(40, 120, 100, 100);
  await expect(a).resolves.toBeUndefined();
  await expect(b).resolves.toEqual({ x: 155, y: 110, width: 90, height: 90 });
});
