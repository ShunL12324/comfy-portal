import { TOAST_TEXT_LIMIT, toastEdge, toastOffset, toastQueue, toastText } from '@/utils/toast-queue';

describe('toastQueue', () => {
  beforeEach(() => toastQueue.reset());

  it('replaces the showing toast with a new one', () => {
    toastQueue.show('info', 'First');
    const second = toastQueue.show('error', 'Second', 'Details');
    expect(toastQueue.getState().toast).toEqual({
      id: second,
      type: 'error',
      title: 'Second',
      message: 'Details',
      edge: 'top',
    });
  });

  it('gives the same text a new id, so its timer restarts', () => {
    const first = toastQueue.show('success', 'Saved');
    const second = toastQueue.show('success', 'Saved');
    expect(second).not.toBe(first);
  });

  it('hides only the toast it was asked to', () => {
    const first = toastQueue.show('info', 'First');
    const second = toastQueue.show('info', 'Second');
    toastQueue.hide(first);
    expect(toastQueue.getState().toast?.id).toBe(second);
    toastQueue.hide(second);
    expect(toastQueue.getState().toast).toBeNull();
  });

  it('shows in the last host mounted, and hands back when it unmounts', () => {
    const app = toastQueue.hostId();
    const modal = toastQueue.hostId();
    toastQueue.addHost(app);
    expect(toastQueue.isActiveHost(app)).toBe(true);
    const removeModal = toastQueue.addHost(modal);
    expect(toastQueue.isActiveHost(modal)).toBe(true);
    expect(toastQueue.isActiveHost(app)).toBe(false);
    removeModal();
    expect(toastQueue.isActiveHost(app)).toBe(true);
  });

  it('tells subscribers about every change', () => {
    const listener = jest.fn();
    const unsubscribe = toastQueue.subscribe(listener);
    const id = toastQueue.show('info', 'Hello');
    toastQueue.hide(id);
    unsubscribe();
    toastQueue.show('info', 'Unheard');
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('shows flattened, clamped text; a blank message is dropped', () => {
    toastQueue.show('error', 'Title\n', '   ');
    expect(toastQueue.getState().toast).toMatchObject({ title: 'Title', message: undefined });
  });
});

describe('toastText', () => {
  it('flattens whitespace and cuts a runaway message with an ellipsis', () => {
    expect(toastText('  line one\n\n   line two  ')).toBe('line one line two');
    const long = toastText('x'.repeat(TOAST_TEXT_LIMIT + 50));
    expect(long).toHaveLength(TOAST_TEXT_LIMIT);
    expect(long.endsWith('…')).toBe(true);
    expect(toastText('short')).toBe('short');
    expect(toastText(undefined)).toBeUndefined();
  });
});

describe('toast placement', () => {
  it('shows under the app bar on a page, at the bottom while a sheet is open', () => {
    expect(toastEdge(0)).toBe('top');
    expect(toastEdge(1)).toBe('bottom');
    expect(toastEdge(2)).toBe('bottom');
  });

  it('clears the app bar row at the top and the home indicator at the bottom', () => {
    const safe = { top: 62, bottom: 34 };
    expect(toastOffset('top', safe, 64, 8)).toBe(62 + 64 + 8);
    expect(toastOffset('bottom', safe, 64, 16)).toBe(34 + 16);
  });

  it('keeps the edge it was shown with', () => {
    toastQueue.reset();
    toastQueue.show('success', 'Copied', undefined, 'bottom');
    expect(toastQueue.getState().toast?.edge).toBe('bottom');
  });
});
