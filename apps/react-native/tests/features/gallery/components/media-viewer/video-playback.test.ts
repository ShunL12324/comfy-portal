import { clockLabel, videoPlayback, type Clip } from '@/features/gallery/components/media-viewer/video-playback';

import { AppState } from 'react-native';

afterEach(() => {
  jest.restoreAllMocks();
});

function clip(autoPlay = true) {
  let active = true;
  const listeners = new Map<string, (value?: unknown) => void>();
  const subscribe = (name: string, callback: (value?: unknown) => void) => {
    listeners.set(name, callback);
    return { remove: () => listeners.delete(name) };
  };
  const event = (name: string, payload?: unknown) => listeners.get(name)?.(payload);
  jest
    .spyOn(AppState, 'addEventListener')
    .mockImplementation((name, listener) => subscribe(name, listener as (s?: unknown) => void));
  const player = {
    duration: 6.35,
    currentTime: 0,
    status: 'readyToPlay',
    playing: false,
    play: jest.fn(() => {
      player.playing = true;
      event('playingChange', { isPlaying: true });
    }),
    pause: jest.fn(() => {
      player.playing = false;
      event('playingChange', { isPlaying: false });
    }),
    addListener: subscribe,
    replaceAsync: jest.fn(),
  };
  const result = videoPlayback(
    { id: 'clip', uri: 'local.mov', player: player as unknown as Clip['player'], live: () => active },
    autoPlay,
  );
  const notify = jest.fn();
  const clear = result.subscribe(notify);
  result.allow(true);
  return {
    player,
    result,
    clear,
    notify,
    event,
    recycle: () => {
      active = false;
    },
  };
}

it('seeks both ways on the actual timeline and respects a deliberate pause', () => {
  const { player, result, clear, event } = clip();
  expect(result.snapshot().playing).toBe(true);
  result.move(0.87, true);
  expect(result.snapshot().playing).toBe(false);
  expect(player.currentTime).toBeCloseTo(0.87 * player.duration);
  result.move(0.3, false);
  event('timeUpdate', { currentTime: 2 });
  expect(result.snapshot().time).toBeCloseTo(0.3 * player.duration);
  result.end();
  expect(result.snapshot().playing).toBe(true);
  result.toggle();
  result.move(2, true);
  result.end();
  expect(result.snapshot().playing).toBe(false);
  expect(player.currentTime).toBe(player.duration);
  result.allow(false);
  result.allow(true);
  expect(result.snapshot().playing).toBe(false);
  result.toggle();
  expect(player.currentTime).toBe(0);
  event('playToEnd');
  expect(result.snapshot().time).toBe(player.duration);
  player.playing = false;
  result.toggle();
  expect(result.snapshot().playing).toBe(true);
  clear();
});

it('only retries the selected video once and disregards a completion from a previous page', async () => {
  const { player, event, result, recycle, clear } = clip(false);
  event('statusChange', { status: 'error' });
  expect(result.snapshot().failed).toBe(true);
  let finish!: () => void;
  player.replaceAsync.mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  const first = result.retry();
  await result.retry();
  expect(player.replaceAsync.mock.calls).toEqual([['local.mov']]);
  expect(result.snapshot().pending).toBe(true);
  recycle();
  finish();
  await first;
  expect(player.play).not.toHaveBeenCalled();
  clear();
});

it('a denied retry stays in place, recovery plays, returning from the background stays paused', async () => {
  const { player, event, result, clear } = clip(false);
  event('statusChange', { status: 'error' });
  player.replaceAsync.mockRejectedValueOnce(new Error('missing'));
  await result.retry();
  expect(result.snapshot()).toMatchObject({ pending: false, failed: true });
  await result.retry();
  expect(result.snapshot()).toMatchObject({ playing: true, failed: false });
  event('change', 'background');
  event('change', 'active');
  result.allow(true);
  expect(player.play).toHaveBeenCalledTimes(1);
  expect(result.snapshot().playing).toBe(false);
  clear();
});

it('does not divide by an indeterminate duration or expose an invalid position', () => {
  const { player, event, result, clear } = clip(false);
  player.duration = Infinity;
  event('statusChange', { status: 'readyToPlay' });
  result.seek(15);
  expect(player.currentTime).toBe(0);
  event('sourceLoad', { duration: 92.2 });
  result.seek(990);
  expect(clockLabel(result.snapshot().time)).toBe('1:32');
  expect(clockLabel(NaN)).toBe('0:00');
  clear();
});
