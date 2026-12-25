/**
 * A list creates its rows' system menus after the rows, a few at a time, on-screen rows first, and drops them for
 * rows that scrolled away; a pressed row gets its menu at once.
 */
jest.mock('@/components/ui/design-system/native-menu', () => ({ nativeMenusAvailable: true }));

import { MenuWindow } from '@/components/ui/design-system/menu-window';

const keys = Array.from({ length: 20 }, (_, index) => `k${index}`);
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, index) => from + index);
const mounted = (menus: MenuWindow) => keys.filter((key) => menus.has(key));

describe('MenuWindow', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('waits for the delay, then creates a batch per idle slot, on-screen rows first', () => {
    const menus = new MenuWindow({ ahead: 2, keep: 4, batch: 2, delay: 300 });
    menus.setKeys(keys);
    menus.setVisible(range(5, 7));
    jest.advanceTimersByTime(299);
    expect(mounted(menus)).toEqual([]);
    jest.advanceTimersByTime(1);
    expect(mounted(menus)).toEqual(['k5', 'k6']);
    jest.advanceTimersByTime(100);
    // On screen 5–7, then 8 and 4, then 9 and 3.
    expect(mounted(menus)).toEqual(['k3', 'k4', 'k5', 'k6', 'k7', 'k8', 'k9']);
  });

  it('keeps menus near the screen and drops the ones far from it', () => {
    const menus = new MenuWindow({ ahead: 0, keep: 1, batch: 10, delay: 0 });
    menus.setKeys(keys);
    menus.setVisible(range(0, 2));
    jest.runOnlyPendingTimers();
    expect(mounted(menus)).toEqual(['k0', 'k1', 'k2']);
    menus.setVisible(range(3, 5));
    jest.runOnlyPendingTimers();
    // k2 is one row from the screen and stays; k0 and k1 go.
    expect(mounted(menus)).toEqual(['k2', 'k3', 'k4', 'k5']);
  });

  it('creates a pressed row’s menu in the next task, before its turn', () => {
    const menus = new MenuWindow({ ahead: 0, keep: 0, batch: 1, delay: 1000 });
    const listener = jest.fn();
    menus.subscribe(listener);
    menus.setKeys(keys);
    menus.setVisible(range(0, 3));
    menus.promote('k3');
    expect(menus.has('k3')).toBe(false);
    jest.advanceTimersByTime(0);
    expect(mounted(menus)).toEqual(['k3']);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('stops after dispose', () => {
    const menus = new MenuWindow({ ahead: 0, keep: 0, batch: 1, delay: 0 });
    menus.setKeys(keys);
    menus.setVisible([0]);
    menus.dispose();
    jest.runAllTimers();
    expect(mounted(menus)).toEqual([]);
  });
});
