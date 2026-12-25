import { createPromptFocus, type PromptPart } from '@/features/comfy-node/utils/prompt-focus';

function make(nodeId: string, input: string, text: string): PromptPart & { commit: jest.Mock } {
  return { nodeId, input, title: input, read: () => text, commit: jest.fn((next: string) => (text = next)) };
}
function storyboard() {
  const opening = make('30:1', 'opening', 'Dawn');
  const notes = make('30:2', 'notes', 'Other node');
  const middle = make('30:1', 'middle', 'Noon');
  const end = make('30:1', 'end', 'Sunset');
  const fields = [opening, notes, middle, end];
  return { fields, opening, middle, end, notes, session: createPromptFocus(fields, '30:1', 'opening')! };
}
test('navigation is scoped to the current node, with no jump or wrap at either end', () => {
  const { session, fields } = storyboard();
  expect(createPromptFocus(fields, '30:2', 'opening')).toBeNull();
  session.move(-1);
  expect(session.state()).toMatchObject({ index: 1, count: 3, title: 'opening', dirty: false, changed: false });
  session.move(1);
  expect(session.state()).toMatchObject({ index: 2, title: 'middle' });
  session.move(1);
  session.move(1);
  expect(session.state()).toMatchObject({ index: 3, title: 'end' });
});
test('keeps an independent selection per prompt. Reset discards only the active change', () => {
  const { opening, notes, middle, end, session } = storyboard();
  session.change('Blue dawn');
  session.select({ start: 1, end: 5 });
  session.move(1);
  session.change('Clear noon');
  session.select({ start: 3, end: 3 });
  session.move(-1);
  expect(session.state()).toMatchObject({ text: 'Blue dawn', selection: { start: 1, end: 5 }, dirty: true });
  session.move(1);
  expect(session.state().selection).toEqual({ start: 3, end: 3 });
  session.reset();
  expect(session.state()).toMatchObject({ text: 'Noon', selection: undefined, dirty: true, changed: false });
  session.move(1);
  session.change('');
  for (const field of [opening, notes, middle, end]) expect(field.commit).not.toHaveBeenCalled();
  expect(session.done()).toBe(true);
  expect(session.done()).toBe(false);
  expect(opening.commit).toHaveBeenCalledWith('Blue dawn');
  expect(opening.commit).toHaveBeenCalledTimes(1);
  expect(end.commit).toHaveBeenCalledWith('');
  for (const field of [notes, middle]) expect(field.commit).not.toHaveBeenCalled();
});
test('discarding closes every field and ignores delayed Done and keyboard events', () => {
  const { session, opening } = storyboard();
  session.change('Change');
  session.cancel();
  session.change('Stale change');
  expect(session.done()).toBe(false);
  expect(opening.read()).toBe('Dawn');
});
test('a different value at the destination prevents a partial commit', () => {
  const { session, opening, middle } = storyboard();
  session.change('New dawn');
  middle.commit('Changed elsewhere');
  expect(session.done()).toBe(false);
  expect(opening.read()).toBe('Dawn');
  expect(middle.read()).toBe('Changed elsewhere');
});
test('a single prompt supports undo and can return to a clean state just by typing', () => {
  const single = make('1', 'text', 'low mist');
  const focus = createPromptFocus([single], '1', 'text')!;
  expect(focus.state()).toMatchObject({ index: 1, count: 1, previous: undefined, next: undefined });
  focus.change('low mist and snow');
  focus.change('low mist');
  expect(focus.state().dirty).toBe(false);
  focus.change('replacement');
  focus.reset();
  expect(focus.state().text).toBe('low mist');
  expect(focus.done()).toBe(true);
  expect(single.commit).not.toHaveBeenCalled();
});
