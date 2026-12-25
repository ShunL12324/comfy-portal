import {
  canCancelOwnJobs,
  cancelOwnJobsDescription,
  ownJobs,
  parseQueueItems,
  queueFailureCause,
  queueCount,
  queueJobTitle,
  queueRowAction,
  queueView,
} from '@/features/generation/utils/queue-items';
import type { QueueItem } from '@/services/comfy-client';

const INSTALL = 'install-a';
const job = (promptId: string, clientId?: string): QueueItem => [
  0,
  promptId,
  {},
  clientId ? { client_id: clientId } : {},
  [],
];

test('jobs are this device’s only when their client id carries this install’s prefix', () => {
  const items = parseQueueItems(
    {
      queue_running: [job('run-1', 'comfy-portal-install-a-1abcd')],
      queue_pending: [
        job('wait-1', 'comfy-portal-install-b-1abcd'),
        job('wait-2', 'comfy-portal-install-a-2xyz'),
        job('wait-3'),
      ],
    },
    INSTALL,
  );
  expect(items).toEqual([
    { promptId: 'run-1', isRunning: true, isOwn: true },
    { promptId: 'wait-1', isRunning: false, isOwn: false },
    { promptId: 'wait-2', isRunning: false, isOwn: true },
    { promptId: 'wait-3', isRunning: false, isOwn: false },
  ]);
  expect(ownJobs(items)).toEqual({ running: true, runningId: 'run-1', pendingIds: ['wait-2'], count: 2, others: 2 });
});

test('the queue is loading, not empty, until /queue answers', () => {
  expect(queueView({ items: [] })).toEqual({ kind: 'loading' });
  expect(queueView({ items: [], error: 'No answer from 192.168.1.24:8188' })).toEqual({
    kind: 'unreachable',
    cause: 'No answer from 192.168.1.24:8188',
  });
  expect(queueView({ items: [], receivedAt: 1 })).toEqual({ kind: 'empty' });
});

test('a refresh that fails keeps the last answer and its time', () => {
  const items = [{ promptId: 'run-1', isRunning: true, isOwn: true }];
  expect(queueView({ items, receivedAt: 1000, error: 'No answer' })).toEqual({
    kind: 'items',
    refreshFailed: { cause: 'No answer', receivedAt: 1000 },
  });
  expect(queueView({ items, receivedAt: 1000 })).toEqual({ kind: 'items' });
});

test('failure causes say whether the server answered', () => {
  const server = { host: '192.168.1.24', port: 8188 };
  expect(queueFailureCause(new Error('Failed to get queue (HTTP 502)'), server)).toBe(
    'The server answered the queue request with HTTP 502',
  );
  expect(queueFailureCause(new TypeError('Network request failed'), server)).toBe('No answer from 192.168.1.24:8188');
});

const CAN_STOP = { ok: true } as const;
const OLD_SERVER = {
  ok: false,
  reason: 'Stopping a running job needs ComfyUI 0.3.57 or newer; this server runs 0.3.50',
} as const;

test('the cancel confirm names the count and what stays', () => {
  const withRunning = { running: true, runningId: 'r', pendingIds: ['a'], count: 2, others: 1 };
  expect(cancelOwnJobsDescription(withRunning, CAN_STOP)).toBe(
    'This cancels 2 jobs this device queued, including the running one. 1 job from other clients stays in the queue.',
  );
  expect(
    cancelOwnJobsDescription({ running: false, runningId: undefined, pendingIds: ['a'], count: 1, others: 0 }),
  ).toBe("This removes 1 job this device queued. Other clients' jobs are not affected.");
});

test('on a server that can only stop everything, the confirm leaves the running job and says why', () => {
  const withRunning = { running: true, runningId: 'r', pendingIds: ['a'], count: 2, others: 1 };
  expect(cancelOwnJobsDescription(withRunning, OLD_SERVER)).toBe(
    'This removes 1 job this device queued. Its running job keeps running. ' +
      'Stopping a running job needs ComfyUI 0.3.57 or newer; this server runs 0.3.50. ' +
      '1 job from other clients stays in the queue.',
  );
  expect(canCancelOwnJobs(withRunning, OLD_SERVER)).toBe(true);
  // Only a running job, and it can't be stopped here: the entry has nothing to reach.
  const runningOnly = { running: true, runningId: 'r', pendingIds: [], count: 1, others: 0 };
  expect(canCancelOwnJobs(runningOnly, OLD_SERVER)).toBe(false);
  expect(canCancelOwnJobs(runningOnly, CAN_STOP)).toBe(true);
});

test('other clients’ jobs and jobs of unknown owner are read-only', () => {
  const items = parseQueueItems(
    {
      queue_running: [job('run-1', 'comfy-portal-install-b-1abcd')],
      queue_pending: [job('wait-1', 'comfy-portal-install-b-1abcd'), job('wait-2')],
    },
    INSTALL,
  );
  for (const item of items) {
    expect(queueRowAction(item, CAN_STOP)).toEqual({ kind: 'none', note: 'Other client' });
  }
  expect(ownJobs(items)).toMatchObject({ running: false, runningId: undefined, pendingIds: [], count: 0 });
  expect(canCancelOwnJobs(ownJobs(items), CAN_STOP)).toBe(false);
});

test('this device’s running job stops only where the server can stop it alone', () => {
  const running = { promptId: 'run-1', isRunning: true, isOwn: true };
  const waiting = { promptId: 'wait-1', isRunning: false, isOwn: true };
  expect(queueRowAction(running, CAN_STOP)).toEqual({ kind: 'stop' });
  expect(queueRowAction(running, OLD_SERVER)).toEqual({ kind: 'stop-unavailable', reason: OLD_SERVER.reason });
  expect(queueRowAction(running, undefined)).toMatchObject({ kind: 'stop-unavailable' });
  // Removing a waiting job is by id on every server.
  expect(queueRowAction(waiting, OLD_SERVER)).toEqual({ kind: 'remove' });
});

test('the queue count is every job the sheet lists, running and waiting', () => {
  expect(queueCount({ queue_running: [job('r')], queue_pending: [job('a'), job('b')] })).toBe(3);
  expect(queueCount({ queue_running: [], queue_pending: [] })).toBe(0);
});

test('the queue identifies the workflow by both server and prompt, and never labels a foreign job as ours', () => {
  const jobs = [
    { serverId: 'other', promptId: 'run-1', workflowId: 'a' },
    { serverId: 'studio', promptId: 'run-1', workflowId: 'a', destination: 'other' },
    { serverId: 'studio', promptId: 'run-1', workflowId: 'b' },
  ];
  const workflows = [
    { id: 'a', name: 'Cabin' },
    { id: 'b', name: 'Portrait' },
  ];
  const own = { promptId: 'run-1', isRunning: true, isOwn: true };
  expect(queueJobTitle(own, { id: 'studio' }, jobs, workflows)).toBe('Portrait');
  expect(queueJobTitle(own, { id: 'studio', tokenSlot: 'other' }, jobs, workflows)).toBe('Cabin');
  expect(queueJobTitle(own, { id: 'studio', tokenSlot: 'new' }, jobs, workflows)).toBe('This device');
  expect(queueJobTitle(own, { id: 'studio' }, jobs, [])).toBe('This device');
  expect(queueJobTitle(own, { id: 'gone' }, jobs, workflows)).toBe('This device');
  expect(queueJobTitle({ ...own, isOwn: false }, { id: 'studio' }, jobs, workflows)).toBe('Other client');
});
