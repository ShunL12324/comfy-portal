import { useChatInboxStore } from '@/features/ai-assistant/stores/chat-inbox-store';

let mockUuid = 0;
jest.mock('@/utils/uuid', () => ({ generateUUID: () => `id-${++mockUuid}` }));

const KEY = 'agent:main';
const inbox = () => useChatInboxStore.getState();
const texts = () => (inbox().inbox[KEY] ?? []).map((item) => `${item.mode}:${item.text}`);

beforeEach(() => {
  useChatInboxStore.setState({ inbox: {}, delivered: {}, ended: {}, afterStop: {} });
});

test('notes go in as one delivery per step, queued messages stay', () => {
  inbox().add(KEY, 'use RunPod', 'steer');
  inbox().add(KEY, 'then report', 'queue');
  inbox().add(KEY, 'and 48 GB', 'steer');
  expect(inbox().deliver(KEY, 2)).toMatchObject({ step: 2, text: 'use RunPod\n\nand 48 GB' });
  expect(inbox().deliver(KEY, 3)).toBeUndefined();
  expect(texts()).toEqual(['queue:then report']);
  expect(
    inbox()
      .takeDelivered(KEY)
      .map((delivery) => delivery.step),
  ).toEqual([2]);
  expect(inbox().takeDelivered(KEY)).toEqual([]);
});

test('after a clean turn: late notes first, then queued messages one turn at a time', () => {
  inbox().add(KEY, 'first queued', 'queue');
  inbox().add(KEY, 'second queued', 'queue');
  inbox().add(KEY, 'too late for the last step', 'steer');
  expect(inbox().followUp(KEY, true)).toEqual({ send: 'too late for the last step' });
  expect(inbox().followUp(KEY, true)).toEqual({ send: 'first queued' });
  expect(inbox().followUp(KEY, true)).toEqual({ send: 'second queued' });
  expect(inbox().followUp(KEY, true)).toEqual({});
});

test('after a stop or an error notes return to the field and the queue waits', () => {
  inbox().add(KEY, 'queued', 'queue');
  inbox().add(KEY, 'a note', 'steer');
  expect(inbox().followUp(KEY, false)).toEqual({ restore: 'a note' });
  expect(texts()).toEqual(['queue:queued']);
});

test('stop and send: waiting notes go out with it, once', () => {
  inbox().add(KEY, 'a note', 'steer');
  inbox().stopAndSend(KEY, 'start over with 2 GPUs');
  expect(inbox().followUp(KEY, false)).toEqual({ send: 'a note\n\nstart over with 2 GPUs' });
  expect(inbox().followUp(KEY, false)).toEqual({});
});

test('mode switches and removal; only the inbox is saved', () => {
  inbox().add(KEY, 'x', 'steer');
  const [item] = inbox().inbox[KEY];
  inbox().setMode(KEY, item.id, 'queue');
  expect(texts()).toEqual(['queue:x']);
  inbox().remove(KEY, item.id);
  expect(inbox().inbox[KEY]).toBeUndefined();
  const { partialize } = useChatInboxStore.persist.getOptions();
  expect(Object.keys(partialize!(useChatInboxStore.getState()) as object)).toEqual(['inbox']);
});
