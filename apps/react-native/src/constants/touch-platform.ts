import { TOUCH_PLATFORMS } from './touch-platforms';

/** iOS and web: Metro picks `touch-platform.android.ts` on Android. Node tools (Tailwind, ESLint) read this one. */
export const platformTouch = TOUCH_PLATFORMS.ios;
