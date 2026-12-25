/**
 * The touch target per platform: 44 pt on iOS and web, 48 dp on Android.
 * The sheet's centred gesture band grows with it (design-system/touch.ts).
 * `touch-platform.ts` picks one of these at bundle time; tests and tools read both here.
 */
export const TOUCH_PLATFORMS = {
  ios: { target: 44, handle: 16 },
  android: { target: 48, handle: 16 },
} as const;
