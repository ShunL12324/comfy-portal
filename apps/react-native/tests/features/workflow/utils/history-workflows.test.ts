import type { WorkflowAsset, WorkflowBinding } from '@/features/workflow/types';
import {
  historyConnectionNames,
  historyRemovalIsCurrent,
  historyRows,
  historyOrdinals,
  checkHistoryPicks,
  searchHistory,
} from '@/features/workflow/utils/history-workflows';

const asset = (id: string, name: string, date: string): WorkflowAsset => ({
  id,
  name,
  data: {},
  createdAt: date,
  updatedAt: date,
  thumbnail: 'file:///thumbnail.png',
});
const binding = (id: string, assetId: string, serverId: string, lastUsed?: string): WorkflowBinding => ({
  id,
  assetId,
  serverId,
  addMethod: 'file',
  lastUsed,
});
const studioA = { id: 'a', name: 'Studio' };
const studioB = { id: 'b', name: 'Studio' };
const camera = asset('camera', 'Film grain', '2026-10-20');
const draft = asset('draft', 'Unused film', '2026-12-01');
const archive = asset('archive', 'Landscape', '2026-12-02');
const portrait = asset('portrait', 'Portrait', '2026-12-03');
const assets = [camera, draft, archive, portrait];
const bindings = [
  binding('a', camera.id, 'a', '2026-12-08'),
  binding('b', camera.id, 'b', '2026-12-10'),
  binding('c', camera.id, 'b', '2026-12-06'),
  binding('d', portrait.id, 'a', '2026-12-09'),
  binding('e', draft.id, 'removed', 'invalid'),
];

test('sorts by most recent use on any server, keeps detached history and tolerates invalid legacy dates', () => {
  const rows = historyRows({ assets, bindings }, [studioA, studioB]);
  expect(rows.map(({ asset }) => asset)).toEqual([camera, portrait, archive, draft]);
  expect(rows[0].asset).toBe(camera);
  expect(rows[0].lastUsed).toEqual(new Date('2026-12-10'));
  expect(rows[2].servers).toEqual([]);
  expect(rows[3].servers).toEqual([]);
  expect(rows[3].lastUsed).toBeUndefined();
  expect(assets[1]).toBe(draft);
});

test('two same-named servers count separately, two bindings to one server do not', () => {
  const [row] = historyRows({ assets, bindings }, [studioA, studioB]);
  expect(row.servers).toEqual(['Studio', 'Studio']);
  expect(historyConnectionNames(row.servers)).toBe('Studio × 2');
  expect(historyConnectionNames([...row.servers, 'Laptop'])).toBe('Studio × 2, Laptop');
});

test('searching a name preserves recency and clearing a no-match filter restores every asset', () => {
  const rows = historyRows({ assets, bindings }, []);
  expect(searchHistory(rows, '  FILm ').map(({ asset }) => asset.id)).toEqual(['camera', 'draft']);
  expect(searchHistory(rows, 'nothing')).toHaveLength(0);
  expect(searchHistory(rows, '  ')).toBe(rows);
});

test('confirmation follows the displayed graph through reordering but rejects same-ID replacement or removal', () => {
  const [row] = historyRows({ assets, bindings }, [studioA, studioB]);
  expect(historyRemovalIsCurrent(row, { assets: [...assets].reverse(), bindings: [...bindings].reverse() })).toBe(true);
  expect(historyRemovalIsCurrent(row, { assets: [{ ...camera }, portrait], bindings })).toBe(false);
  expect(historyRemovalIsCurrent(row, { assets: [portrait], bindings })).toBe(false);
});

test('added, removed and retargeted connections invalidate a pending removal, unrelated changes do not', () => {
  const [row] = historyRows({ assets, bindings }, [studioA, studioB]);
  expect(historyRemovalIsCurrent(row, { assets, bindings: [...bindings, binding('new', camera.id, 'c')] })).toBe(false);
  expect(historyRemovalIsCurrent(row, { assets, bindings: bindings.slice(1) })).toBe(false);
  expect(
    historyRemovalIsCurrent(row, { assets, bindings: [{ ...bindings[0], serverId: 'c' }, ...bindings.slice(1)] }),
  ).toBe(false);
  expect(historyRemovalIsCurrent(row, { assets, bindings: bindings.slice(0, 3) })).toBe(true);
});

test('same names are distinguishable across search and stale same-id replacements are never silently imported', () => {
  const another = { ...camera, id: 'copy', name: '  FILM grain ' };
  expect([...historyOrdinals([...assets, another])]).toEqual([
    ['camera', '1 of 2'],
    ['copy', '2 of 2'],
  ]);
  expect(checkHistoryPicks([another, { ...draft }], [draft, another, camera])).toEqual([another]);
});
