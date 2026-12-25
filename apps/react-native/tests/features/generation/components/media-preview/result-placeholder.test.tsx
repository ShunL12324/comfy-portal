/* eslint-disable import/first -- the stand-ins must be declared before the modules that import them */
/**
 * The empty result area: while a run is active, the ring and the bar's own verb and nothing else; idle, a lost
 * run's notice until dismissed, then the invitation.
 */
import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

let mockSubmitting = false;
let mockNodeId: string | undefined;
let mockStatus: 'idle' | 'queued' | 'generating' | 'downloading' = 'idle';

function mockLeaf(name: string) {
  return function MockLeaf(props: any) {
    const { createElement: h } = jest.requireActual('react');
    return h(name, props, props.children);
  };
}

jest.mock('@/components/ui/design-system/interaction-motion', () => ({ useMotionReduced: () => true }));
jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('@/constants/icons', () => new Proxy({}, { get: () => () => null }));
jest.mock('@/components/ui/icon', () => ({ Icon: mockLeaf('Icon') }));
jest.mock('@/components/ui/rotating-spinner', () => ({ RotatingSpinner: mockLeaf('RotatingSpinner') }));
jest.mock('@/components/ui/design-system/primitives', () => ({ Copy: mockLeaf('Copy'), Row: mockLeaf('Row') }));
jest.mock('@/components/ui/design-system/notice', () => ({ Notice: mockLeaf('Notice') }));
jest.mock('@/components/ui/design-system/press-surface', () => ({ PressSurface: mockLeaf('Press') }));
jest.mock('@/features/generation/context/generation-context', () => ({
  useGenerationStatus: () => ({ status: mockStatus, currentNodeId: mockNodeId }),
  useGenerationQueue: () => ({ submitting: mockSubmitting }),
}));

import { ResultPlaceholder } from '@/features/generation/components/media-preview/result-placeholder';
import { useLostRunsStore } from '@/features/generation/stores/lost-runs-store';

const trees: ReactTestRenderer[] = [];
afterEach(() => {
  act(() => trees.splice(0).forEach((tree) => tree.unmount()));
});

async function render() {
  let tree!: ReactTestRenderer;
  await act(async () => {
    tree = create(createElement(ResultPlaceholder, { serverId: 'server-1', workflowId: 'wf' }));
  });
  trees.push(tree);
  return tree;
}

const texts = (tree: ReactTestRenderer) =>
  tree.root.findAllByType('Copy' as any).map((node) => [node.props.children].flat().join(''));

beforeEach(() => {
  mockStatus = 'idle';
  mockSubmitting = false;
  mockNodeId = '57';
  useLostRunsStore.setState({ lost: {} });
});

test('an active run shows the ring and the bar’s verb, nothing that could contradict the bar', async () => {
  mockStatus = 'generating';
  const tree = await render();
  expect(tree.root.findAllByType('RotatingSpinner' as any)).toHaveLength(1);
  expect(texts(tree)).toEqual(['Generating']);

  mockStatus = 'downloading';
  expect(texts(await render())).toEqual(['Saving']);
});

test('idle shows a lost run until dismissed, then the invitation', async () => {
  useLostRunsStore.getState().markLost('server-1', 'wf', { promptId: 'p1', lostAt: 1 });
  const tree = await render();
  const notice = tree.root.findByType('Notice' as any);
  expect(notice.props.title).toBe('Generation lost');
  expect(notice.props.action.label).toBe('Dismiss');

  await act(async () => notice.props.action.onPress());
  expect(tree.root.findAllByType('Notice' as any)).toHaveLength(0);
  expect(texts(tree)).toEqual(['Your results appear here', 'Set up the workflow, then generate']);
});

test('another workflow’s lost run is not shown here', async () => {
  useLostRunsStore.getState().markLost('server-1', 'other', { promptId: 'p1', lostAt: 1 });
  expect((await render()).root.findAllByType('Notice' as any)).toHaveLength(0);
});

test('switching to Results before acceptance shows immediate feedback and stays on the same screen', async () => {
  mockSubmitting = true;
  mockNodeId = undefined;
  const view = await render();
  const update = () =>
    act(() => view.update(createElement(ResultPlaceholder, { serverId: 'server-1', workflowId: 'wf' })));
  expect(texts(view)).toEqual(['Submitting']);
  mockStatus = 'queued';
  update();
  expect(texts(view)).toEqual(['Submitting']);
  mockSubmitting = false;
  update();
  expect(texts(view)).toEqual(['Queued']);
  mockStatus = 'generating';
  update();
  expect(texts(view)).toEqual(['Generating']);
  mockNodeId = '57';
  update();
  expect(texts(view)).toEqual(['Generating']);
});
