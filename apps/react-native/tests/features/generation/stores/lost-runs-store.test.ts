import {
  isLostRunOnScreen,
  lostRunKey,
  showLostRunsOnScreen,
  useLostRunsStore,
} from '@/features/generation/stores/lost-runs-store';

jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

beforeEach(() => useLostRunsStore.setState({ lost: {} }));

test('one lost run per workflow, the latest; clearing one leaves the others', () => {
  const { markLost, clear } = useLostRunsStore.getState();
  markLost('s', 'a', { promptId: 'p1', lostAt: 1 });
  markLost('s', 'a', { promptId: 'p2', lostAt: 2 });
  markLost('s', 'b', { promptId: 'p3', lostAt: 3 });
  expect(useLostRunsStore.getState().lost).toEqual({
    [lostRunKey('s', 'a')]: { promptId: 'p2', lostAt: 2 },
    [lostRunKey('s', 'b')]: { promptId: 'p3', lostAt: 3 },
  });

  clear('s', 'a');
  expect(Object.keys(useLostRunsStore.getState().lost)).toEqual([lostRunKey('s', 'b')]);

  // Clearing a workflow with nothing lost keeps the state object.
  const before = useLostRunsStore.getState();
  clear('s', 'c');
  expect(useLostRunsStore.getState()).toBe(before);
});

test('a Run page counts as on screen until every open copy of it has left', () => {
  expect(isLostRunOnScreen('s', 'a')).toBe(false);
  const first = showLostRunsOnScreen('s', 'a');
  const second = showLostRunsOnScreen('s', 'a');
  expect(isLostRunOnScreen('s', 'a')).toBe(true);
  expect(isLostRunOnScreen('s', 'b')).toBe(false);

  first();
  expect(isLostRunOnScreen('s', 'a')).toBe(true);
  second();
  expect(isLostRunOnScreen('s', 'a')).toBe(false);
});
