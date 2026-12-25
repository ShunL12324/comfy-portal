import type { ReactNode } from 'react';
import { View } from 'react-native';
import { Pressable } from '@/components/ui/pressable';
import { Action, Copy, StateIcon, useDesign } from '@/components/ui/design-system/primitives';
import { AlertCircle, X, type PortalIcon } from '@/constants/icons';
import { designTokens as t } from '@/constants/design-tokens';
import { displayedParameter } from '@/features/workflow/utils/run-nodes';

interface FileRowProps {
  kind: 'image' | 'video' | 'audio';
  icon: PortalIcon;
  title?: string;
  value?: string;
  missing?: boolean;
  hint?: ReactNode;
  badge?: ReactNode;
  player?: ReactNode;
  onChoose: () => void;
  onOpen?: () => void;
  playing?: boolean;
  onClear: () => void;
  children?: ReactNode;
}

/** Preview, replace and clear are independent targets. They never propagate a
 * release to another action, even if the server refreshes while held. */
export function MediaFileRow({
  kind,
  icon,
  title,
  value,
  missing,
  hint,
  badge,
  player,
  playing,
  onChoose,
  onOpen,
  onClear,
  children,
}: FileRowProps) {
  const c = useDesign();
  const name = value ? displayedParameter(kind, value) : undefined;
  const audio = kind === 'audio' && !missing;
  const target = missing || !onOpen ? onChoose : onOpen;
  const openLabel =
    target === onChoose ? `Choose ${kind}` : `${kind === 'image' ? 'View' : playing ? 'Pause' : 'Play'} ${name}`;
  const choose = name ? `Replace ${kind}` : `Choose ${kind}`;
  const tile = {
    width: t.node.mediaWidth,
    height: t.node.mediaHeight,
    borderRadius: t.radius.panel,
    backgroundColor: c.well,
  };
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.node.inset }}>
      {name ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={openLabel}
          onPress={target}
          style={[
            { alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
            audio
              ? {
                  width: t.height.action,
                  height: t.height.action,
                  borderRadius: t.radius.pill,
                  backgroundColor: c.well,
                }
              : tile,
          ]}
        >
          {missing ? (
            <>
              <StateIcon icon={AlertCircle} size={t.icon.medium} />
              <Copy muted size="metadata" style={{ marginTop: t.node.inlineGap }}>
                Unavailable
              </Copy>
            </>
          ) : (
            children
          )}
          {!missing && badge}
        </Pressable>
      ) : null}
      <View style={{ flex: 1, minWidth: 0 }}>
        {name && (
          <Copy numberOfLines={2} ellipsizeMode="middle" style={{ fontFamily: t.font.medium }}>
            {name}
          </Copy>
        )}
        {!missing && name && player}
        {!missing && name && hint}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={choose}
          accessibilityHint={title}
          onPress={onChoose}
          style={{ minHeight: t.height.touch, flexDirection: 'row', gap: t.node.inlineGap, alignItems: 'center' }}
        >
          {!name && <StateIcon icon={icon} size={t.icon.large} />}
          <Copy style={{ fontFamily: t.font.semibold, flexShrink: 1 }} size={name ? 'label' : 'body'}>
            {choose}
          </Copy>
        </Pressable>
      </View>
      {name && <Action label={`Clear ${kind}`} kind="text" icon={X} onPress={onClear} />}
    </View>
  );
}
