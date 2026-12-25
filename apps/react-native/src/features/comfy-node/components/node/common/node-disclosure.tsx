import { Collapsible } from '@/components/ui/design-system/collapsible';
import { Copy, useDesign } from '@/components/ui/design-system/primitives';
import { PressSurface } from '@/components/ui/design-system/press-surface';
import { TransitionView } from '@/components/ui/design-system/transition-view';
import { useMotionReduced } from '@/components/ui/design-system/use-motion-reduced';
import { designTokens as t } from '@/constants/design-tokens';
import { ChevronDown } from '@/constants/icons';
import { useState, type ReactNode } from 'react';
import { View } from 'react-native';

export function NodeDisclosure({
  label,
  open,
  onPress,
  testID,
  spoken,
}: {
  label: string;
  open: boolean;
  onPress: () => void;
  testID: string;
  spoken?: string;
}) {
  const c = useDesign();
  const reduced = useMotionReduced();
  return (
    <PressSurface
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={spoken ?? label}
      accessibilityState={{ expanded: open }}
      onPress={onPress}
      feedback="row"
      outerStyle={{ marginHorizontal: -t.layout.rowY }}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: t.layout.rowY,
        minHeight: t.height.field + t.layout.status,
      }}
    >
      <Copy style={{ flex: 1, fontFamily: t.font.medium, color: open ? c.secondary : c.ink }}>{label}</Copy>
      <TransitionView
        animate={{ rotate: open ? '180deg' : '0deg' }}
        transition={{ duration: reduced ? 0 : t.motion.base }}
      >
        <ChevronDown size={t.icon.medium} color={c.secondary} />
      </TransitionView>
    </PressSurface>
  );
}

export function AdvancedInputs({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <View>
      <NodeDisclosure label="Advanced" testID="run-advanced" open={open} onPress={() => setOpen(!open)} />
      <Collapsible open={open}>
        <View style={{ gap: t.layout.field, paddingBottom: t.layout.related }}>{children}</View>
      </Collapsible>
    </View>
  );
}
