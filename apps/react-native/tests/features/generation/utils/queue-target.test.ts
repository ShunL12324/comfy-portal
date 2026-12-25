import type { PendingJob } from '@/features/generation/stores/pending-jobs-store';
import type { MediaAsset } from '@/features/gallery/stores/media-store';
import type { Server } from '@/features/server/types';
import { queueLink, queueRoute, queuedRun, targetFor, recentReceipts } from '@/features/generation/utils/queue-target';

const server = { id: 's', tokenSlot: 'slot-1' } as Server;
const receipt = {
  serverId: server.id,
  workflowId: 'flow',
  promptId: 'id',
  destination: server.tokenSlot,
  queuedAt: 1797121234500,
  reuseAssetId: 'source',
} as PendingJob;
const file = (id: string, offset: number) =>
  ({
    id,
    path: 'file:///' + id,
    kind: 'image',
    workflowId: 'flow',
    serverId: server.id,
    metadata: {
      promptId: 'id',
      destination: 'slot-1',
      originalUrl: 'local',
      timestamp: new Date(receipt.queuedAt + offset).toISOString(),
    },
  }) as MediaAsset;
const pair = [file('night', 3), file('dawn', 2)];
test('follow a receipt to both outputs in capture order, never another task with the same ID', () => {
  const target = targetFor(receipt);
  const { params } = queueRoute(target);
  expect(params).toEqual({
    serverId: 's',
    workflowId: 'flow',
    queuePrompt: 'id',
    queueAt: String(receipt.queuedAt),
    reuseAssetId: 'source',
  });
  expect(queueLink(server, 'flow', params, [receipt], [])).toEqual(target);
  expect(queueLink({ ...server, tokenSlot: 'new' }, 'flow', params, [receipt], [])).toBeUndefined();
  expect(queueLink(server, 'another', params, [receipt], [])).toBeUndefined();
  expect(queuedRun(target, [{ ...receipt, queuedAt: receipt.queuedAt + 10 }], pair)).toBeUndefined();
  const other = [{ ...pair[0], serverId: 'changed' }, { ...pair[0], workflowId: 'other' }, file('stale', -1)];
  expect(queuedRun(target, [], other)).toBeUndefined();
  expect(queuedRun(target, [], [...other, ...pair])!.run!.ids).toEqual(['file:///dawn', 'file:///night']);
});
test('the last eight receipts belong to the open address and keep partial downloads together', () => {
  const active = { ...receipt, promptId: 'in-progress' };
  const rows = recentReceipts(
    server,
    [active, receipt, { ...receipt, destination: 'other', promptId: 'hidden' }],
    pair,
    new Set(['in-progress']),
  );
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ saved: 2, transfer: receipt, asset: pair[0] });
  const { params } = queueRoute(rows[0].target);
  expect(params).toEqual({ serverId: 's', workflowId: 'flow', queueAsset: 'night' });
  expect(queueLink(server, 'flow', params, [], pair)).toEqual(rows[0].target);
  expect(queueLink(server, 'flow', params, [], [pair[1]])).toBeUndefined();
  expect(queuedRun(rows[0].target, [], [pair[1]])).toBeUndefined();
  expect(
    recentReceipts(
      server,
      Array.from({ length: 11 }, (_, i) => ({ ...receipt, promptId: String(i) })),
      [],
      new Set(),
    ),
  ).toHaveLength(8);
});
