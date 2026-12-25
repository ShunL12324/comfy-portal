import { Image } from 'expo-image';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { PressSurface } from '@/components/ui/design-system/press-surface';
import { Action, Copy, useDesign } from '@/components/ui/design-system/primitives';
import { designTokens as t, iconStroke } from '@/constants/design-tokens';
import { ChevronRight, ImagePlus, X } from '@/constants/icons';
import { WorkflowPrint } from './workflow-print';

export function CoverTile({ id, uri, size = t.height.touch }: { id: string; uri?: string; size?: number }) {
  const [broken, setBroken] = useState<string>();
  return (
    <View style={{ width: size, height: size, borderRadius: t.radius.small, overflow: 'hidden' }}>
      {uri && uri !== broken ? (
        <Image
          accessible={false}
          source={{ uri }}
          recyclingKey={uri}
          contentFit="cover"
          style={StyleSheet.absoluteFill}
          onError={() => setBroken(uri)}
        />
      ) : (
        <WorkflowPrint id={id} />
      )}
    </View>
  );
}

/** The cover is a separate draft value. Clearing it takes effect only on Save. */
export function CoverField({
  uri,
  onPick,
  onClear,
  disabled,
}: {
  uri?: string;
  onPick: () => void;
  onClear: () => void;
  disabled: boolean;
}) {
  const c = useDesign();
  const title = uri ? 'Change cover' : 'Add cover';
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', marginHorizontal: -t.layout.related }}>
      <PressSurface
        testID="workflow-cover"
        feedback="row"
        accessibilityRole="button"
        accessibilityLabel={title}
        disabled={disabled}
        onPress={onPick}
        outerStyle={{ flex: 1 }}
        style={{ minHeight: t.height.action, flexDirection: 'row', gap: t.layout.field, alignItems: 'center' }}
      >
        {uri ? (
          <CoverTile uri={uri} id={uri} size={t.height.search} />
        ) : (
          <ImagePlus size={t.icon.large} strokeWidth={iconStroke(t.icon.large)} color={c.secondary} />
        )}
        <View style={{ flex: 1, gap: t.layout.label }}>
          <Copy>{title}</Copy>
          {!uri && (
            <Copy size="metadata" muted>
              Optional
            </Copy>
          )}
        </View>
        <ChevronRight size={t.icon.control} strokeWidth={iconStroke(t.icon.control)} color={c.muted} />
      </PressSurface>
      {!!uri && (
        <Action
          testID="workflow-cover-remove"
          kind="text"
          label="Remove cover"
          icon={X}
          disabled={disabled}
          onPress={onClear}
        />
      )}
    </View>
  );
}
