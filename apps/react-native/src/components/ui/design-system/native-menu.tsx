import type { NativeMenuProps } from './native-menu.types';

export type { NativeMenuItem, NativeMenuProps, SFSymbol } from './native-menu.types';

/** System menus are iOS 26's (native-menu.ios.tsx); Android and web keep the app's menus. */
export const nativeMenusAvailable: boolean = false;

/** Never used where `nativeMenusAvailable` is false; it only draws the trigger. */
export function NativeMenu({ children }: NativeMenuProps) {
  return <>{children}</>;
}
