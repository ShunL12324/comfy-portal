import type { ReactNode } from 'react';
import { ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Copy, StateIcon, useDesign } from '@/components/ui/design-system/primitives';
import { designTokens as t } from '@/constants/design-tokens';
import type { PortalIcon } from '@/constants/icons';
import { useContentInsets } from '@/hooks/use-floating-insets';
import { StudioMark } from './studio-mark';

type Props = {
  title?: string;
  message?: string;
  icon?: PortalIcon;
  children?: ReactNode;
};

/** Loading, failed reads and unavailable routes share one unobstructed way out.
 * The scroll container stays usable at accessibility sizes and in landscape. */
export function WorkspaceState({ title, icon, message, children }: Props) {
  const { top, bottom } = useContentInsets();
  const { left, right } = useSafeAreaInsets();
  const c = useDesign();
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="never"
      style={{ flex: 1, backgroundColor: c.paper }}
      contentContainerStyle={{
        flexGrow: 1,
        justifyContent: 'center',
        alignItems: 'center',
        paddingLeft: left + t.layout.section,
        paddingRight: right + t.layout.section,
        paddingTop: top + t.layout.section,
        paddingBottom: bottom + t.layout.section,
      }}
    >
      <View style={{ gap: t.layout.inset, alignItems: 'center', maxWidth: 320 }}>
        {icon ? <StateIcon icon={icon} size={t.icon.studio} /> : <StudioMark opening={!title} />}
        {title && (
          <Copy
            accessibilityRole={icon ? 'header' : 'alert'}
            size="title"
            style={{ textAlign: 'center', maxWidth: 248, fontFamily: t.font.semibold }}
          >
            {title}
          </Copy>
        )}
        <Copy muted size="label" accessibilityLiveRegion="polite" style={{ textAlign: 'center', maxWidth: 245 }}>
          {message ?? (title ? 'Your saved data is still here.' : 'Opening your workspace…')}
        </Copy>
        {children ? <View style={{ paddingTop: t.layout.related }}>{children}</View> : null}
      </View>
    </ScrollView>
  );
}
