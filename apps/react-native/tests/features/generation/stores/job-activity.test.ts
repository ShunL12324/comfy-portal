import { observeSubmission, studioTask, useJobActivity } from '@/features/generation/stores/job-activity';
const first = { promptId: 'q1', workflowId: 'f1', serverId: 'a', queuedAt: 1 };
const second = { ...first, queuedAt: 2, promptId: 'q2', workflowId: 'f2' };
const read = () => studioTask([second, first], { id: 'a' }, useJobActivity.getState());
const progress = { progress: { value: 5, max: 20 } };
afterEach(() => useJobActivity.setState([], true));
it('shows only accepted work, keeps an executing first job and drops its sampler data on save', () => {
  const a = observeSubmission(() => first),
    b = observeSubmission(() => second);
  a.report();
  b.report();
  expect(read()).toBeUndefined();
  a.report({ status: 'queued', progress });
  expect(read()).toMatchObject({ job: first, label: 'Queued', count: 1, percent: undefined });
  a.report({ status: 'generating', progress });
  b.report({ status: 'queued', progress });
  expect(read()).toMatchObject({ job: first, label: 'Generating', count: 2, percent: 25 });
  a.report({ status: 'downloading', progress });
  expect(read()).toMatchObject({ job: first, label: 'Saving', percent: undefined });
  b.report({ status: 'generating', progress });
  expect(read()).toMatchObject({ job: second, label: 'Generating' });
  a.finish();
  b.finish();
  expect(read()).toMatchObject({ label: 'Check queue', percent: undefined });
  expect(useJobActivity.getState()).toHaveLength(0);
});
it('requires an exact receipt, destination, attempt and workflow, ignoring withdrawn requests', () => {
  const changes = [
    { destination: 'new' },
    { serverId: 'b' },
    { promptId: 'another' },
    { queuedAt: 8 },
    { workflowId: 'copy' },
  ];
  for (const change of changes) {
    const handle = observeSubmission(() => ({ ...first, ...change }));
    handle.report({ status: 'generating', progress });
    expect(read()?.label).toBe('Check queue');
    handle.finish();
  }
  expect(studioTask([{ ...first, queueRemoval: { absentAt: 3 } }], { id: 'a' }, [])).toBeUndefined();
  expect(studioTask([first], { id: 'a', tokenSlot: 'new' }, [])).toBeUndefined();
});
