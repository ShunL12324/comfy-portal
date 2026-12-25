import * as Haptics from 'expo-haptics';
import { Platform } from 'react-native';
import { hapticDue } from '@/components/ui/design-system/motion-rules';

/**
 * The app's four haptic verbs.
 * Nothing else vibrates: plain buttons, copying, streamed text and progress stay silent, one action gets at most
 * one verb, and a native control that already ticks (a switch, a system menu) gets none from us. Off on web; the
 * system's own haptics setting applies on device. Failures are ignored: a haptic is never worth an error.
 */
let lastSelection: number | undefined;

const fire = (run: () => Promise<void>) => {
  if (Platform.OS === 'web') return;
  run().catch(() => {});
};

export const haptics = {
  /**
   * A discrete choice really changed: a segment, a chip, a stepper step, a slider crossing a step, starting a
   * selection. While dragging, ticks are merged to one per `motion.hapticGap`.
   */
  selection(now = Date.now()) {
    if (!hapticDue(now, lastSelection)) return;
    lastSelection = now;
    fire(() => Haptics.selectionAsync());
  },
  /** A long press that opened a menu or a sheet. */
  light() {
    fire(() => Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light));
  },
  /** A long foreground task finished: a generation, a destroyed instance. */
  success() {
    fire(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success));
  },
  /** Something was clearly blocked or failed. */
  warning() {
    fire(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning));
  },
};

/** Test seam: forget the last selection tick. */
export function resetHaptics() {
  lastSelection = undefined;
}
