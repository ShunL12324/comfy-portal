import type { VideoPlayer } from 'expo-video';
import { AppState } from 'react-native';

export interface Clip {
  id: string;
  uri: string;
  player: VideoPlayer;
  live: () => boolean;
}

export function clockLabel(time: number) {
  const seconds = Number.isFinite(time) ? Math.max(0, Math.floor(time)) : 0;
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
}

function durationOf(player: VideoPlayer) {
  return Number.isFinite(player.duration) && player.duration > 0 ? player.duration : 0;
}
function limit(value: number, max: number) {
  return Number.isFinite(value) ? Math.min(max, Math.max(0, value)) : 0;
}

function snapshot(player: VideoPlayer) {
  const duration = durationOf(player);
  return {
    duration,
    time: limit(player.currentTime, duration),
    playing: player.playing === true,
    failed: player.status === 'error',
    pending: false,
  };
}

/** Use the native clock as the source of truth. A seek, transient menu
 * or reversal can pause the player without erasing the last explicit tap.
 * Dismissing the viewer or backgrounding the app always wins over a retry. */
export function videoPlayback(clip: Clip, autoPlay: boolean) {
  const { player, uri } = clip;
  let value = snapshot(player);
  let wanted = autoPlay;
  let enabled = false;
  let dragging = false;
  let foreground = AppState.currentState !== 'inactive' && AppState.currentState !== 'background';
  let notify: (() => void) | undefined;
  let request = 0;

  const live = () => !!notify && clip.live();
  const available = () => live() && foreground && enabled;
  const update = (patch: Partial<typeof value>) => {
    if (!live()) return;
    value = { ...value, ...patch };
    notify?.();
  };
  const seek = (position: number) => {
    if (!available() || value.failed || !value.duration) return;
    const time = limit(position, value.duration);
    player.currentTime = time;
    update({ time });
  };
  const subscribe = (change: () => void) => {
    notify = change;
    value = snapshot(player);
    const tracks = [
      player.addListener('timeUpdate', ({ currentTime }) => {
        if (!dragging) update({ time: limit(currentTime, value.duration) });
      }),
      player.addListener('playingChange', ({ isPlaying }) => {
        if (!live()) return;
        if (isPlaying && (!available() || !wanted || dragging)) player.pause();
        else update({ playing: isPlaying });
      }),
      player.addListener('playToEnd', () => {
        wanted = false;
        update({ playing: false, time: value.duration });
      }),
      player.addListener('statusChange', ({ status }) => {
        if (!live()) return;
        if (status === 'error') {
          wanted = false;
          player.pause();
          update({ failed: true, playing: false });
        } else if (status === 'readyToPlay') update({ failed: false, duration: durationOf(player) });
      }),
      player.addListener('sourceLoad', ({ duration }) => {
        if (Number.isFinite(duration) && duration > 0) update({ duration });
      }),
      AppState.addEventListener('change', (state) => {
        foreground = state === 'active';
        if (!foreground && live()) {
          wanted = false;
          request++;
          player.pause();
          update({ pending: false, playing: false });
        }
      }),
    ];
    return () => {
      request++;
      notify = undefined;
      tracks.forEach((listener) => listener.remove());
      if (clip.live()) player.pause();
    };
  };
  const allow = (next: boolean) => {
    enabled = next;
    if (!clip.live()) return;
    if (!enabled) {
      dragging = false;
      player.pause();
    } else if (wanted && foreground && !value.failed) player.play();
  };
  const toggle = () => {
    if (!available() || value.failed) return;
    wanted = !player.playing;
    if (!wanted) return player.pause();
    if (value.duration && value.time >= value.duration) seek(0);
    player.play();
  };
  const retry = async () => {
    if (!available() || value.pending) return;
    const id = ++request;
    update({ pending: true });
    try {
      await player.replaceAsync(uri);
      if (!live() || id !== request) return;
      update(snapshot(player));
      if (available() && !value.failed) {
        wanted = true;
        player.play();
      }
    } catch {
      if (id === request) update({ failed: true, pending: false });
    }
  };
  return {
    snapshot: () => value,
    subscribe,
    allow,
    available,
    toggle,
    seek,
    retry,
    move(fraction: number, first: boolean) {
      if (!available()) return;
      if (first) {
        dragging = true;
        player.pause();
      }
      if (dragging) seek(fraction * value.duration);
    },
    end() {
      if (!dragging) return;
      dragging = false;
      if (wanted && available()) player.play();
    },
  };
}
