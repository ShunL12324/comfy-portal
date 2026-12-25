import { usePrintRelay } from '@/features/workflow/components/print-relay';
import { useIsFocused } from 'expo-router/react-navigation';
import { useLayoutEffect, useRef } from 'react';
import { useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { viewerLayout, viewerImageRect } from './viewer-layout';

export interface ViewerOrigin {
  id: string;
  uri: string;
  aspect: number;
}

/** Preserve the actual parent of the editor. A native Modal must leave the
 * screen before a stack push, but its originating viewer is still open. */
export function ViewerReturn({ origin, onReturn }: { origin: ViewerOrigin; onReturn: (release?: () => void) => void }) {
  const focused = useIsFocused();
  const away = useRef(false);
  const returning = useRef(false);
  const relay = usePrintRelay();
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  useLayoutEffect(() => {
    if (!focused) {
      away.current = true;
      return;
    }
    if (!away.current || returning.current) return;
    returning.current = true;
    const bounds = { width, height };
    const rect = viewerImageRect(origin.aspect, bounds, viewerLayout(bounds, insets, origin.aspect).area);
    if (relay) relay.resumeViewer(origin.id, origin.uri, rect, onReturn);
    else onReturn();
  }, [focused, relay, origin, onReturn, width, height, insets]);
  return null;
}
