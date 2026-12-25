import type { MediaAsset } from '@/features/gallery/stores/media-store';
import type { WorkflowRecord } from '@/features/workflow/types';
import { libraryCovers, libraryRows } from '@/features/workflow/utils/studio-library';

const row = (id: string, name = id, extra: Partial<WorkflowRecord> = {}): WorkflowRecord => ({
  id,
  name,
  createdAt: new Date(0),
  serverId: 'one',
  data: {},
  addMethod: 'file',
  ...extra,
});
const image = (workflowId: string, path: string, destination?: string, extra = {}) =>
  ({ workflowId, path, kind: 'image', serverId: 'one', metadata: { destination }, ...extra }) as MediaAsset;
const list = { query: '', source: 'all', search: false, pinned: [] };

it('prefers the assigned cover, falls back to the latest readable image of this exact binding and address only', () => {
  const records = [row('a', 'Cabin', { thumbnail: 'assigned' }), row('b', 'Cabin', { thumbnail: 'missing' }), row('c')];
  const media = [
    image('a', 'other', 'current'),
    image('b', 'earlier-address'),
    image('b', 'another-server', 'current', { serverId: 'two' }),
    image('b', 'other-binding', 'current', {
      metadata: { destination: 'current', producedBy: { workflowBindingId: 'a' } },
    }),
    image('b', 'bad', 'current'),
    image('b', 'latest', 'current'),
    image('b', 'old', 'current'),
    image('c', 'movie', 'current', { kind: 'video' }),
  ];
  expect([...libraryCovers(records, media, { id: 'one', tokenSlot: 'current' }, new Set(['bad', 'missing']))]).toEqual([
    ['a', 'assigned'],
    ['b', 'latest'],
  ]);
  expect(libraryCovers(records, media, { id: 'one' }, new Set(['missing'])).get('b')).toBe('earlier-address');
});

function flatten(rows: ReturnType<typeof libraryRows>) {
  return rows.flatMap(({ first, second }) => (second ? [first, second] : [first]));
}

it.each([1, 3, 4, 5, 9, 90])('retains a lead and two columns with %i records, even without covers', (count) => {
  const records = Array.from({ length: count }, (_, i) => row(String(i)));
  const recent = String(count - 1);
  const cards = libraryRows(records, new Map(), { ...list, recent });
  expect(cards.map((r) => r.kind)).toEqual(['featured', ...Array(Math.floor(count / 2)).fill('pair')]);
  expect(cards[0].first).toMatchObject({ lastOpened: true, record: { id: recent } });
  expect(flatten(cards).map((e) => e.record.id)).toEqual([recent, ...records.slice(0, -1).map((r) => r.id)]);
  const mixed = libraryRows(records, new Map([['0', 'photo']]), { ...list, recent });
  expect(flatten(mixed).map((e) => e.record.id)).toEqual(flatten(cards).map((e) => e.record.id));
  const initial = libraryRows(records, new Map(), { ...list, recent: 'removed' });
  expect(initial[0].first).toMatchObject({ lastOpened: false, record: { id: '0' } });
  expect(initial.filter((r) => r.first.lastOpened)).toHaveLength(0);
});

it('preserves pin order across opening, search and a missing pin without mutating the library', () => {
  const rows = Array.from({ length: 90 }, (_, i) => row(String(i), 'Study ' + (90 - i)));
  const options = { ...list, pinned: ['deleted', '6', '5', '6', '2'] };
  const covers = new Map(rows.map((r) => [r.id, 'cover']));
  const result = libraryRows(rows, covers, options);
  expect(result[0]).toMatchObject({
    kind: 'featured',
    first: { pinned: true, lastOpened: false, record: { id: '6' } },
  });
  expect(
    flatten(result)
      .slice(0, 5)
      .map((e) => e.record.id),
  ).toEqual(['6', '5', '2', '0', '1']);
  const opened = flatten(libraryRows(rows, covers, { ...options, recent: '5' }));
  expect(opened.slice(0, 5).map((e) => e.record.id)).toEqual(['5', '6', '2', '0', '1']);
  expect(opened).toHaveLength(90);
  const all = libraryRows(rows, covers, { ...options, search: true });
  expect(all.every((r) => r.kind === 'compact')).toBe(true);
  expect(all[9].first.record.name).toBe('Study 10');
  expect(rows[0].id).toBe('0');
  expect(libraryRows([], covers, options)).toEqual([]);
});

it('keeps the accessible identity of duplicate titles during source and text filtering', () => {
  const name = 'House near the lake '.repeat(7).trim();
  const rows = [row('a', name), row('b', name, { addMethod: 'server-sync' }), row('c', name)];
  const options = { ...list, query: ' Lake ', search: true, pinned: ['b'] };
  const all = libraryRows(rows, new Map(), options);
  const only = libraryRows(rows, new Map(), { ...options, source: 'server' });
  expect(all.map((r) => r.first.label)).toEqual([name + ', Imported · 1', name + ', Server', name + ', Imported · 2']);
  expect(only).toHaveLength(1);
  expect(only[0].first).toEqual(all[1].first);
  expect(only[0].divider).toBe(false);
  expect(libraryRows(rows, new Map(), { ...options, query: 'Absent' })).toHaveLength(0);
});
