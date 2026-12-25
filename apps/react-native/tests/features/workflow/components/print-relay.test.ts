import { createRelay, travelTime, workflowPlate } from '@/features/workflow/components/print-relay';

jest.mock('react-native-reanimated', () => ({ cancelAnimation: jest.fn() }));
jest.mock('react-native-worklets', () => ({}));
jest.mock('expo-router', () => ({}));
jest.mock('expo-image', () => ({}));
jest.mock('expo-linear-gradient', () => ({}));
jest.mock('@/store/theme', () => ({}));

type Slot = Parameters<ReturnType<typeof createRelay>['register']>[0];
type Ticket = Parameters<Parameters<typeof createRelay>[1]>[0];
const big = { x: 21, y: 185, width: 360, height: 450, radius: 24 };
const thumb = { x: 30, y: 136, width: 44, height: 55, radius: 9 };
const full = { x: 0, y: 185, width: 402, height: 502.5 };
function slot(place: Slot['place'], box = big, id = 'b', uri = 'dusk.png') {
  return { place, id, uri, featured: true, cover: jest.fn(), measure: jest.fn(async () => box) };
}
function setup(reduced = false) {
  let shown: Ticket;
  let position = 0;
  const stage = createRelay(
    {
      get: () => position,
      set: (next: number) => {
        position = next;
      },
    } as Parameters<typeof createRelay>[0],
    (value) => {
      shown = value;
    },
  );
  stage.resize({ width: 402, height: 874, reduced });
  const add = (item: Slot) => {
    const drop = stage.register(item);
    stage.updated(item, true);
    return drop;
  };
  return {
    stage,
    add,
    get: () => shown,
    seek: (v: number) => {
      position = v;
    },
  };
}
const frames = async () => {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
};
beforeEach(() => {
  jest.useFakeTimers();
});
afterEach(() => {
  jest.clearAllTimers();
  jest.useRealTimers();
});

it('waits for the correct, decoded original and treats connection revisions separately', async () => {
  const { stage, add, get } = setup();
  const a = slot('shelf', big, workflowPlate('s', 'cabin', 'v1'));
  add(a);
  const push = jest.fn();
  stage.enter(a, push);
  await frames();
  const pending = get()!;
  expect(pending.from).toEqual(big);
  expect(push).not.toHaveBeenCalled();
  stage.decode(pending.serial, true);
  stage.decode(pending.serial, true);
  expect(push).toHaveBeenCalledTimes(1);
  const changed = slot('cover', thumb, workflowPlate('s', 'cabin', 'v2'));
  const cover = slot('cover', thumb, a.id);
  add(changed);
  stage.register(cover);
  await frames();
  expect(changed.measure).not.toHaveBeenCalled();
  expect(cover.cover).not.toHaveBeenCalled();
  stage.updated(cover, true);
  await frames();
  expect(cover.cover).toHaveBeenCalledWith(true, big);
  expect(get()?.to).toEqual(thumb);
  stage.finish(pending.serial);
  expect(cover.cover).toHaveBeenLastCalledWith(false);
  expect(get()).toBeUndefined();
});

it('backs out from the current image size and a late completion cannot uncover the next flight', async () => {
  const { stage, add, get, seek } = setup();
  const a = slot('result');
  const b = slot('source', thumb);
  const leave = add(a);
  stage.enter(a, leave);
  await frames();
  const first = get()!.serial;
  stage.decode(first, true);
  add(b);
  await frames();
  seek(0.5);
  const go = jest.fn();
  stage.pop('b', 'source', go);
  expect(go).toHaveBeenCalledTimes(1);
  add(a);
  await frames();
  stage.finish(first);
  const back = get()!;
  expect(back.from.width).toBe((big.width + thumb.width) / 2);
  expect(back.to).toEqual(big);
  expect(travelTime('result', back.from, back.to!, back.prior)).toBe(235);
  stage.finish(back.serial);
  expect(get()).toBeUndefined();
});

it('keeps the viewer as the parent of the draft, even with the same work behind it', async () => {
  const { stage, add, get } = setup();
  const image = slot('result');
  const go = jest.fn();
  stage.enter(image, go, full);
  const first = get()!.serial;
  stage.decode(first, true);
  const draft = slot('source', thumb);
  add(draft);
  await frames();
  stage.finish(first);
  stage.pop('b', 'source', go);
  await frames();
  const second = get()!.serial;
  stage.decode(second, true);
  add(image);
  await frames();
  expect(image.measure).not.toHaveBeenCalled();
  const resume = jest.fn();
  stage.resumeViewer(image.id, image.uri, full, resume);
  expect(get()?.to).toEqual({ ...full, radius: 0 });
  stage.finish(second);
  expect(resume).toHaveBeenCalledTimes(1);
  expect(get()?.to).toBeDefined();
  resume.mock.calls[0][0]();
  expect(get()).toBeUndefined();
});

it('drops a stale tap when the original disappears while being measured', async () => {
  const { stage, add, get } = setup();
  const shelf = slot('shelf');
  const recycle = add(shelf);
  const go = jest.fn();
  stage.enter(shelf, go);
  recycle();
  await frames();
  jest.runOnlyPendingTimers();
  expect(get()).toBeUndefined();
  expect(go).not.toHaveBeenCalled();
});

it('releases a failed or missing native display once, with no lingering opaque layer', async () => {
  const { stage, add, get } = setup();
  const a = slot('shelf');
  add(a);
  const go = jest.fn();
  stage.enter(a, go);
  stage.enter(a, go);
  await frames();
  const pending = get()!;
  jest.advanceTimersByTime(1000);
  stage.decode(pending.serial, true);
  expect(go).toHaveBeenCalledTimes(1);
  expect(get()).toBeUndefined();
  stage.enter(a, go);
  await frames();
  stage.decode(get()!.serial, false);
  expect(go).toHaveBeenCalledTimes(2);
  expect(get()).toBeUndefined();
});

it('skips motion when reduced and releases a covered image on a dimension change', async () => {
  const { stage, add, get } = setup(true);
  const a = slot('shelf');
  const b = slot('cover', thumb);
  add(a);
  const go = jest.fn();
  stage.enter(a, go);
  expect(go).toHaveBeenCalledTimes(1);
  expect(get()).toBeUndefined();
  stage.resize({ width: 402, height: 874, reduced: false });
  stage.enter(a, go);
  await frames();
  stage.decode(get()!.serial, true);
  add(b);
  await frames();
  stage.resize({ width: 874, height: 402, reduced: false });
  expect(b.cover).toHaveBeenLastCalledWith(false);
  expect(go).toHaveBeenCalledTimes(2);
  expect(get()).toBeUndefined();
});

it.each([big, thumb])(
  'carries an unillustrated workflow from its actual box without an image callback',
  async (from) => {
    const { stage, get } = setup();
    const address = workflowPlate('one', 'plain', 'key');
    const a = { ...slot('shelf', from, address), uri: undefined, pattern: 'plain' };
    const b = { ...slot('cover', thumb, address), uri: undefined, pattern: 'plain' };
    const unmount = stage.register(a);
    const go = jest.fn(unmount);
    stage.enter(a, go);
    await frames();
    expect(go).toHaveBeenCalledTimes(1);
    expect(stage.entrance(address)).toEqual(from);
    expect(stage.entrance(workflowPlate('one', 'plain', 'other'))).toBeUndefined();
    const leave = stage.register(b);
    await frames();
    expect(get()).toMatchObject({ to: thumb, work: { pattern: 'plain', place: 'cover' } });
    stage.finish(get()!.serial);
    expect(b.cover).toHaveBeenLastCalledWith(false);
    stage.pop(address, 'cover', leave);
    await frames();
    stage.register({ ...a, measure: async () => big });
    await frames();
    expect(get()).toMatchObject({ from: thumb, to: big, work: { pattern: 'plain', place: 'shelf' } });
  },
);

it('does not block an undecoded card, waits for overprint display before routing, and never sends an existing cover to a different result', async () => {
  const { stage, add, get } = setup();
  const a = slot('shelf', big);
  stage.register(a);
  const go = jest.fn();
  stage.enter(a, go);
  expect(go).toHaveBeenCalledTimes(1);
  expect(get()).toBeUndefined();
  stage.updated(a, true);
  stage.enter(a, go);
  await frames();
  const delayed = get()!;
  // Never reveal the opaque relay backdrop on the next rAF before the copy has displayed.
  jest.advanceTimersByTime(17);
  expect(go).toHaveBeenCalledTimes(1);
  expect(get()?.depart).toBe(go);
  stage.decode(delayed.serial, true);
  expect(go).toHaveBeenCalledTimes(2);
  expect(get()?.depart).toBeUndefined();
  const b = slot('cover', big, a.id, 'dawn.png');
  add(b);
  expect(get()).toBeUndefined();
  expect(b.cover).not.toHaveBeenCalled();
  expect(b.measure).not.toHaveBeenCalled();
  jest.runOnlyPendingTimers();
  expect(go).toHaveBeenCalledTimes(2);
  expect(get()).toBeUndefined();
});

it('releases navigation on decode timeout without revealing a blank backdrop when overprint display is slow', async () => {
  const { stage, add, get } = setup();
  const a = slot('shelf', big);
  add(a);
  const go = jest.fn();
  stage.enter(a, go);
  await frames();
  expect(get()?.depart).toBe(go);
  jest.advanceTimersByTime(239);
  expect(go).not.toHaveBeenCalled();
  expect(get()?.depart).toBe(go);
  jest.advanceTimersByTime(1);
  expect(go).toHaveBeenCalledTimes(1);
  expect(get()).toBeUndefined();
});

it('can turn a small card back into the newly promoted large one and immediately change workflows', async () => {
  const { stage, add, get, seek } = setup();
  const a = slot('shelf', { ...big, x: 200, y: 610, width: 160, height: 142 });
  const cover = slot('cover', thumb);
  add(a);
  stage.enter(a, jest.fn());
  await frames();
  stage.decode(get()!.serial, true);
  add(cover);
  await frames();
  seek(0.4);
  const first = get()!;
  const back = jest.fn();
  stage.pop(a.id, 'cover', back);
  expect(back).toHaveBeenCalledTimes(1);
  add(slot('shelf', big));
  await frames();
  expect(get()?.to).toEqual(big);
  expect(get()?.from.x).toBeCloseTo(132);
  const second = get()!;
  const other = slot('shelf', thumb, 'other', 'harbour.png');
  add(other);
  stage.enter(other, jest.fn());
  await frames();
  stage.finish(first.serial);
  stage.finish(second.serial);
  stage.decode(get()!.serial, true);
  const dest = slot('cover', big, 'other', 'harbour.png');
  add(dest);
  await frames();
  expect(get()?.work.id).toBe('other');
  expect(dest.cover).toHaveBeenCalledWith(true, thumb);
  expect(cover.cover).toHaveBeenLastCalledWith(false);
});
