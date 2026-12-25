import { EdgeFade } from '@/components/ui/design-system/edge-fade';
import { useDesign } from '@/components/ui/design-system/primitives';
import { designTokens as t } from '@/constants/design-tokens';
import {
  contentInsets,
  FloatingInsetsProvider,
  useFloatingInsets,
  type FloatingInsets,
} from '@/hooks/use-floating-insets';
import { useMemo, type ReactNode } from 'react';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

/** The body starts below the measured header. Only the live activity bar floats over it. */
export interface FloatingBar {
  insets: FloatingInsets;
  floating: FloatingInsets;
}

export function useFloatingBar(): FloatingBar {
  const safe = useSafeAreaInsets();
  const outer = useFloatingInsets();
  const { bottom } = contentInsets(safe, outer);
  const liveBar = outer.bottom;
  return useMemo(
    () => ({
      floating: { top: 0, bottom: liveBar },
      insets: { top: t.navigation.contentGap, bottom },
    }),
    [bottom, liveBar],
  );
}

/**
 * Header and body share one continuous sheet of paper. The header owns the top
 * inset. The last row clears the home indicator via frame.insets.bottom, and
 * the edge fade also covers rows that stop midway through a scroll.
 */
export function FloatingBarPage({ frame, bar, children }: { frame: FloatingBar; bar: ReactNode; children: ReactNode }) {
  const c = useDesign();
  const safe = useSafeAreaInsets();
  const sides = { paddingLeft: safe.left, paddingRight: safe.right };
  return (
    <View style={{ flex: 1, backgroundColor: c.paper }}>
      <View testID="page-header" style={{ paddingTop: safe.top, ...sides }}>
        {bar}
      </View>
      <View testID="page-content" style={{ flex: 1, minHeight: 0, overflow: 'hidden', ...sides }}>
        <FloatingInsetsProvider value={frame.floating}>{children}</FloatingInsetsProvider>
      </View>
      {safe.bottom > 0 && !frame.floating.bottom && (
        <View
          pointerEvents="none"
          testID="page-home-indicator"
          style={{ position: 'absolute', bottom: 0, left: 0, right: 0, height: safe.bottom }}
        >
          <EdgeFade edge="bottom" color={c.paper} solid={0.65} />
        </View>
      )}
    </View>
  );
}
