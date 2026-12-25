import AsyncStorage from '@react-native-async-storage/async-storage';
import { useStudioStore } from '@/features/workflow/stores/studio-store';

it('restores explicit choices per connection, independently of edits and the current screen', async () => {
  const state = useStudioStore.getState();
  state.select('A');
  state.opened('A', 'workflow-1');
  state.togglePin('workflow-1');
  state.select('B');
  state.opened('B', 'workflow-2');
  state.togglePin('workflow-2');
  state.opened('A', 'workflow-3');
  const raw = await AsyncStorage.getItem('studio-preferences');
  const expected = {
    selectedId: 'B',
    recent: { A: 'workflow-3', B: 'workflow-2' },
    pinned: ['workflow-1', 'workflow-2'],
  };
  expect(JSON.parse(raw!).state).toEqual(expected);
  state.togglePin('workflow-1');
  expect(useStudioStore.getState().pinned).toEqual(['workflow-2']);
  await AsyncStorage.setItem('studio-preferences', raw!);
  await useStudioStore.persist.rehydrate();
  expect(useStudioStore.getState()).toMatchObject(expected);
});
