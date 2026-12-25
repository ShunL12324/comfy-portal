/** Four haptic verbs, merged drag ticks, silence on web. */
import * as Haptics from 'expo-haptics';
import { Platform } from 'react-native';
import { haptics, resetHaptics } from '@/utils/haptics';

jest.mock('expo-haptics', () => ({
  selectionAsync: jest.fn(async () => {}),
  impactAsync: jest.fn(async () => {}),
  notificationAsync: jest.fn(async () => {}),
  ImpactFeedbackStyle: { Light: 'light' },
  NotificationFeedbackType: { Success: 'success', Warning: 'warning' },
}));

const os = Platform.OS;
beforeEach(() => {
  jest.clearAllMocks();
  resetHaptics();
  Platform.OS = os;
});
afterAll(() => {
  Platform.OS = os;
});

test('selection ticks merge to one per 80 ms while dragging', () => {
  haptics.selection(1000);
  haptics.selection(1030);
  haptics.selection(1079);
  haptics.selection(1080);
  expect(Haptics.selectionAsync).toHaveBeenCalledTimes(2);
});

test('each verb has one platform feedback', () => {
  haptics.light();
  haptics.success();
  haptics.warning();
  expect(Haptics.impactAsync).toHaveBeenCalledWith('light');
  expect(Haptics.notificationAsync).toHaveBeenNthCalledWith(1, 'success');
  expect(Haptics.notificationAsync).toHaveBeenNthCalledWith(2, 'warning');
});

test('nothing vibrates on web, and a failing haptic is ignored', async () => {
  Platform.OS = 'web';
  haptics.selection(0);
  haptics.light();
  expect(Haptics.selectionAsync).not.toHaveBeenCalled();
  expect(Haptics.impactAsync).not.toHaveBeenCalled();
  Platform.OS = os;
  (Haptics.impactAsync as jest.Mock).mockRejectedValueOnce(new Error('no engine'));
  expect(() => haptics.light()).not.toThrow();
  await Promise.resolve();
});
