import { belongsToServer, destinationOf } from '@/features/generation/utils/job-identity';
import { usePendingJobsStore } from '@/features/generation/stores/pending-jobs-store';
import type { Workflow } from '@/features/workflow/types';

jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

beforeEach(async () => {
  await usePendingJobsStore.persist.rehydrate();
  usePendingJobsStore.setState({ jobs: [] });
});
test('server-scoped prompt ids do not cancel or rename another server task', () => {
  const state = usePendingJobsStore.getState();
  state.addJob({ serverId: 'a', promptId: 'shared', workflowId: 'w', queuedAt: 1 });
  state.addJob({ serverId: 'b', promptId: 'shared', workflowId: 'w', queuedAt: 2 });
  state.replaceJobId('a', 'shared', 'assigned');
  expect(usePendingJobsStore.getState().jobs.map((j) => j.promptId)).toEqual(['assigned', 'shared']);
  state.removeJob('a', 'assigned');
  expect(usePendingJobsStore.getState().jobs.map((j) => j.serverId)).toEqual(['b']);
});
test('a task owns its submitted graph and server id correction deduplicates recovery', () => {
  const graph: Workflow = { '1': { id: '1', class_type: 'KSampler', inputs: { seed: 42 }, _meta: undefined } };
  const state = usePendingJobsStore.getState();
  state.addJob({ serverId: 'a', promptId: 'chosen', workflowId: 'w', queuedAt: 1, workflowSnapshot: graph });
  graph['1'].inputs.seed = 99;
  state.addJob({ serverId: 'a', promptId: 'assigned', workflowId: 'w', queuedAt: 2 });
  state.replaceJobId('a', 'chosen', 'assigned');
  expect(usePendingJobsStore.getState().jobs).toHaveLength(1);
  expect(usePendingJobsStore.getState().jobs[0].workflowSnapshot?.['1'].inputs.seed).toBe(42);
});

test('legacy, replacement, and returned addresses can each own the same server and prompt ID', () => {
  const store = usePendingJobsStore.getState();
  const job = { serverId: 's', workflowId: 'w', promptId: 'same', queuedAt: 1 };
  const server = { id: 's', name: 'A', host: 'a.invalid', token: 'never-persist-this', tokenSlot: 'slot-b' };
  store.addJob(job);
  store.addJob({ ...job, promptId: 'local', ...destinationOf(server) });
  store.addJob({ ...job, destination: 'slot-a-again' });
  store.replaceJobId('s', 'local', 'same', 'slot-b');
  const jobs = usePendingJobsStore.getState().jobs;
  expect(jobs.map((j) => j.destination)).toEqual([undefined, 'slot-b', 'slot-a-again']);
  expect(jobs.filter((j) => belongsToServer(j, server))).toEqual([jobs[1]]);
  expect(jobs.filter((j) => belongsToServer(j, { id: 's' }))).toEqual([jobs[0]]);
  expect(jobs.filter((j) => belongsToServer(j, undefined))).toEqual([]);
  expect(JSON.stringify(jobs)).not.toMatch(/never-persist-this|a\.invalid/);
  store.removeJob('s', 'same');
  expect(usePendingJobsStore.getState().jobs).toEqual([jobs[1], jobs[2]]);
  store.removeJob('s', 'same', 'slot-a-again');
  expect(usePendingJobsStore.getState().jobs).toEqual([jobs[1]]);
});
