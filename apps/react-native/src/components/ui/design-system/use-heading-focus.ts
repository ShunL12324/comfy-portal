import { useEffect, useRef } from 'react';
import { AccessibilityInfo, findNodeHandle, Platform } from 'react-native';

type Heading = NonNullable<Parameters<typeof findNodeHandle>[0]>;

/** Announce a newly presented title. A field that took focus while a sheet rose keeps it. */
export function useHeadingFocus<T extends Heading>(identity: string, delay = 0) {
  const ref = useRef<T>(null);
  useEffect(() => {
    const target = ref.current;
    if (!target) return;
    const web = Platform.OS === 'web';
    // React Native Web forwards an element and explicitly rejects native handles.
    const element = web ? (target as unknown as HTMLElement) : null;
    const previous = element?.ownerDocument.activeElement;
    function focus() {
      if (target !== ref.current) return;
      if (element) {
        if (
          !element.isConnected ||
          element.closest('[inert], [aria-hidden="true"]') ||
          previous !== element.ownerDocument.activeElement ||
          previous?.matches('input, textarea, select, [contenteditable="true"]')
        )
          return;
        element.tabIndex = -1;
        element.focus({ preventScroll: true });
        return;
      }
      const node = findNodeHandle(target);
      if (node != null) AccessibilityInfo.setAccessibilityFocus(node);
    }
    if (!delay) return focus();
    const timer = setTimeout(focus, delay);
    return () => clearTimeout(timer);
  }, [identity, delay]);
  return ref;
}
