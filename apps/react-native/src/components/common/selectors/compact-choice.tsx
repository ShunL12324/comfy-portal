import { ChevronDown, ChevronRight } from '@/constants/icons';
import { designTokens as t } from '@/constants/design-tokens';
import { PressSurface } from '@/components/ui/design-system/press-surface';
import { useDesign, Copy } from '@/components/ui/design-system/primitives';
import { View } from 'react-native';

/** A single touch target. Filenames need a full line, short choices sit
 * beside their label. There is no second surface inside the inspector. */
export function CompactChoice({
  title,
  value,
  model,
  dropdown,
  warning,
  onPress,
}: {
  title: string | null;
  value: string;
  model?: boolean;
  dropdown?: boolean;
  warning?: string;
  onPress: () => void;
}) {
  const c = useDesign();
  const Chevron = dropdown ? ChevronDown : ChevronRight;
  return (
    <View>
      <PressSurface
        accessibilityRole="button"
        testID={model ? 'model-selector' : undefined}
        feedback="row"
        accessibilityLabel={[title, value, warning].filter(Boolean).join('. ')}
        onPress={onPress}
        outerStyle={{ marginHorizontal: -t.layout.rowY }}
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          minHeight: model ? t.node.row : t.height.touch,
          paddingHorizontal: t.layout.rowY,
          gap: t.layout.related,
        }}
      >
        {model ? (
          <View style={{ flex: 1, minWidth: 0, gap: t.layout.label }}>
            {!!title && (
              <Copy muted size="label">
                {title}
              </Copy>
            )}
            <Copy numberOfLines={2} ellipsizeMode="middle" style={[t.node.controlText, { fontFamily: t.font.medium }]}>
              {value}
            </Copy>
          </View>
        ) : (
          <>
            {!!title && <Copy style={[t.node.controlText, { fontFamily: t.font.medium, flexShrink: 1 }]}>{title}</Copy>}
            <Copy numberOfLines={2} muted style={{ flexGrow: 1, flexShrink: 1, minWidth: 0, textAlign: 'right' }}>
              {value}
            </Copy>
          </>
        )}
        <Chevron color={c.faint} size={t.icon.control} />
      </PressSurface>
      {!!warning && (
        <Copy muted size="metadata" style={{ marginTop: t.layout.label }}>
          {warning}
        </Copy>
      )}
    </View>
  );
}
