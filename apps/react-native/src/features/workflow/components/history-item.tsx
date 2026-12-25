import { StyleSheet, View } from 'react-native';
import { Sheet } from '@/components/ui/design-system/overlays';
import { Copy, useDesign } from '@/components/ui/design-system/primitives';
import { PressSurface } from '@/components/ui/design-system/press-surface';
import { designTokens as t, iconStroke } from '@/constants/design-tokens';
import { Check, ChevronRight, Info } from '@/constants/icons';
import { formatCount, formatDateTime } from '@/utils/format';
import { CoverTile } from './workflow-cover';
import { NodeListStep } from './node-list';
import type { WorkflowAsset } from '../types';

export function historyCaption(asset: WorkflowAsset, source?: string, ordinal?: string, full = false) {
  const updated = Date.parse(asset.updatedAt);
  return [
    full && formatCount(Object.keys(asset.data).length, 'node'),
    source ? (full ? 'On ' : '') + source : 'Not on any server',
    Number.isFinite(updated) && formatDateTime(new Date(updated)),
    ordinal,
  ]
    .filter(Boolean)
    .join(' · ');
}

export function HistoryItem({
  asset,
  meta,
  onPress,
  onInfo,
  checked,
  disabled,
}: {
  asset: WorkflowAsset;
  meta: string;
  onPress: () => void;
  onInfo?: () => void;
  checked?: boolean;
  disabled?: boolean;
}) {
  const c = useDesign();
  const hasCheck = checked !== undefined;
  const label = asset.name + ', ' + meta;
  return (
    <View style={{ borderBottomColor: c.line, borderBottomWidth: StyleSheet.hairlineWidth }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', marginHorizontal: -t.layout.related }}>
        <PressSurface
          feedback="row"
          outerStyle={{ flex: 1 }}
          style={{
            minHeight: t.height.touch + t.layout.inset * 2,
            flexDirection: 'row',
            alignItems: 'center',
            gap: t.layout.field,
          }}
          testID={`history-asset-${asset.id}`}
          accessibilityRole={hasCheck ? 'checkbox' : 'button'}
          accessibilityLabel={label}
          disabled={disabled}
          accessibilityState={{ disabled, checked }}
          onPress={onPress}
        >
          {hasCheck && (
            <View
              style={{
                width: t.icon.control,
                height: t.icon.control,
                alignItems: 'center',
                justifyContent: 'center',
                borderColor: checked ? c.ink : c.secondary,
                borderRadius: t.icon.control,
                borderWidth: 1,
              }}
            >
              {checked && <Check size={t.icon.small} strokeWidth={iconStroke(t.icon.small)} color={c.ink} />}
            </View>
          )}
          <CoverTile uri={asset.thumbnail} id={asset.id} />
          <View style={{ flex: 1, minWidth: 0, gap: t.layout.badgeY }}>
            <Copy style={{ fontFamily: t.font.medium }} numberOfLines={1}>
              {asset.name}
            </Copy>
            <Copy muted size="metadata" numberOfLines={2}>
              {meta}
            </Copy>
          </View>
          {!onInfo && <ChevronRight size={t.icon.control} color={c.muted} strokeWidth={iconStroke(t.icon.control)} />}
        </PressSurface>
        {onInfo && (
          <PressSurface
            feedback="row"
            disabled={disabled}
            style={{ alignItems: 'center', justifyContent: 'center', minWidth: t.height.touch }}
            testID={`history-inspect-${asset.id}`}
            accessibilityRole="button"
            accessibilityLabel={`View saved nodes, ${label}`}
            onPress={onInfo}
          >
            <Info size={t.icon.control} color={c.secondary} strokeWidth={iconStroke(t.icon.control)} />
          </PressSurface>
        )}
      </View>
    </View>
  );
}

export function SavedIdentity({ asset, meta, large = false }: { asset: WorkflowAsset; meta: string; large?: boolean }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.layout.inset }}>
      <CoverTile uri={asset.thumbnail} id={asset.id} size={large ? t.height.touch * 2 : t.height.touch} />
      <View style={{ flex: 1, minWidth: 0, gap: t.layout.label }}>
        <Copy size={large ? 'section' : 'body'} style={{ fontFamily: t.font.semibold }}>
          {asset.name}
        </Copy>
        <Copy size="metadata" muted>
          {meta}
        </Copy>
      </View>
    </View>
  );
}

export function SavedNodesSheet({
  asset,
  meta,
  open,
  onClose,
}: {
  asset: WorkflowAsset;
  meta: string;
  open: boolean;
  onClose: () => void;
}) {
  return (
    <Sheet title="Saved nodes" open={open} onClose={onClose} stackBehavior="push" snapPoints={['85%']}>
      <SavedIdentity asset={asset} meta={meta} />
      <NodeListStep workflow={asset.data} />
    </Sheet>
  );
}
