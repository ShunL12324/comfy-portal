import { useEffect, useMemo } from 'react';
import { AccessibilityInfo, Platform } from 'react-native';
import Animated from 'react-native-reanimated';
import { RotateCcw } from '@/constants/icons';
import { designTokens as t } from '@/constants/design-tokens';
import { fadeTransitions } from './motion';
import { useMotionReduced } from './use-motion-reduced';
import { Action, Copy, useDesign } from './primitives';
import type { UndoOffer } from './undo-rules';

/**
 * The undo bar: one line saying what changed and
 * Undo, inside the list or panel it belongs to, where the screen reserves its place: never over the keyboard,
 * a footer or the next row. It fades in and out in place; the screen reader hears the change once.
 *
 *   const undo = useUndo();
 *   hide(node); undo.offer({ key: node.id, label: `Hid ${title}`, undo: () => show(node) });
 *   <UndoBar offer={undo.current} onUndo={undo.undo} />
 */
export function UndoBar({
  offer,
  onUndo,
  testID = 'undo-bar',
}: {
  offer?: UndoOffer;
  onUndo: (key: string) => void;
  testID?: string;
}) {
  const c = useDesign();
  const reduced = useMotionReduced();
  const hasOffer = !!offer;
  const transitions = useMemo(() => (hasOffer ? fadeTransitions(reduced) : undefined), [hasOffer, reduced]);
  const key = offer?.key;
  const label = offer?.label;
  // Consecutive nodes can share a title. A preference change alone is never a new receipt.
  useEffect(() => {
    if (key !== undefined && label && Platform.OS !== 'web') {
      AccessibilityInfo.announceForAccessibility(`${label}. Undo available.`);
    }
  }, [key, label]);
  if (!offer) return null;
  return (
    <Animated.View
      key={offer.key}
      testID={testID}
      {...transitions}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: t.layout.related,
        minHeight: t.height.touch,
        paddingLeft: t.layout.rowX,
        borderRadius: t.radius.panel,
        backgroundColor: c.card,
      }}
    >
      <Copy numberOfLines={1} style={{ flex: 1, minWidth: 0 }}>
        {offer.label}
      </Copy>
      <Action kind="text" icon={RotateCcw} onPress={() => onUndo(offer.key)}>
        Undo
      </Action>
    </Animated.View>
  );
}
