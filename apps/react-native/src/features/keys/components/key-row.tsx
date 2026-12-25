import { SheetOption } from '@/components/ui/design-system/overlays';
import { Copy, useDesign } from '@/components/ui/design-system/primitives';
import { MetaLine, type ProgressState } from '@/components/ui/design-system/sheet-content';
import { PressSurface } from '@/components/ui/design-system/press-surface';
import { View } from '@/components/ui/view';
import { designTokens as t, iconStroke } from '@/constants/design-tokens';
import { ChevronRight, type PortalIcon } from '@/constants/icons';
import { memo } from 'react';
import type { SecretId } from '@/services/secrets/catalog';
import { useKeyEntry, type KeyEntry } from '../stores/key-index-store';
import { keyRowLabel, keyRowMeta, keyTone, keyWord } from '../utils/key-status';
import type { KeyInfo } from '../utils/describe-key';

const s = t.sheetContent;
const DOT = 7;

/**
 * A key's tile: its monogram in mono caps (VA, RP, HF), or a glyph for a server's token. Outlined while the key
 * is not set. Decorative: the row's title names the service.
 */
export function KeyTile({
  monogram,
  icon: Icon,
  set,
  size = 'compact',
}: {
  monogram?: string;
  icon?: PortalIcon;
  set: boolean;
  size?: 'compact' | 'regular';
}) {
  const c = useDesign();
  const side = size === 'compact' ? s.compactTile : s.tile;
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{
        width: side,
        height: side,
        borderRadius: t.radius.small,
        backgroundColor: set ? c.raised : 'transparent',
        borderWidth: set ? 0 : 1,
        borderColor: c.boundary,
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
      }}
    >
      {Icon ? (
        <Icon size={t.icon.control} strokeWidth={iconStroke(t.icon.control)} color={set ? c.secondary : c.muted} />
      ) : (
        <Copy mono size="label" style={{ color: set ? c.secondary : c.muted }}>
          {monogram}
        </Copy>
      )}
    </View>
  );
}

/** The status dot of the status set: solid for Valid and Rejected, hollow for Untested and Not set. */
export function KeyDot({ tone }: { tone: ProgressState }) {
  const c = useDesign();
  const fill = tone === 'ready' ? c.ready : tone === 'failed' ? c.danger : undefined;
  return (
    <View
      style={{
        width: DOT,
        height: DOT,
        borderRadius: DOT / 2,
        backgroundColor: fill ?? 'transparent',
        borderWidth: fill ? 0 : 1,
        borderColor: tone === 'offline' ? c.boundary : c.muted,
      }}
    />
  );
}

/**
 * One key: the service, then `● Valid · $22.05 credit · ends 7f3a ·
 * today` (the last four only with `suffix` or a held server token). A saved key opens its sheet (chevron); a missing one says what it unlocks and has its own Add. Never
 * the value, masked or not.
 */
export const KeyRow = memo(function KeyRow({
  id,
  compact,
  info,
  address,
  icon,
  tag,
  held,
  suffix = false,
  onOpen,
  testID,
}: {
  id: SecretId;
  compact?: 'Saved' | 'Add';
  info: KeyInfo;
  address?: string;
  icon?: PortalIcon;
  /** A word after the name, e.g. "in use" on the AI provider the assistant runs on. */
  tag?: string;
  /** A value the form holds until it saves (Add server's token), shown in place of the vault's entry. */
  held?: KeyEntry;
  /**
   * Show a saved key's last four ("ends 7f3a"), visually and spoken. Only Keys & tokens sets it; a form's key row
   * (AI assistant, Edit server) leaves it out. A held server token shows its own.
   */
  suffix?: boolean;
  onOpen: () => void;
  testID?: string;
}) {
  const c = useDesign();
  const stored = useKeyEntry(id);
  const entry = held ?? stored;
  const set = !!entry;
  const tone = keyTone(entry);
  const word = keyWord(entry);
  // A form's row never names a saved key's last four; a held token (not saved yet) keeps its own (sheets.md §3.10).
  const meta = keyRowMeta(entry, info.missing, undefined, { suffix: suffix || held?.kind === 'server' });
  const label = keyRowLabel(info.service, tag, word, address ? [address, ...meta] : meta);
  const body = (
    <>
      <View style={{ flex: 1, minWidth: 0, gap: t.layout.badgeY }}>
        <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: t.layout.status }}>
          <Copy numberOfLines={1} style={{ flexShrink: 1, fontFamily: t.font.medium, color: c.ink }}>
            {info.service}
          </Copy>
          {tag ? (
            <Copy size="metadata" muted numberOfLines={1} style={{ flexShrink: 0 }}>
              {tag}
            </Copy>
          ) : null}
        </View>
        {!!address && (
          <Copy muted size="metadata">
            {address}
          </Copy>
        )}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.layout.status }}>
          {set && <KeyDot tone={tone} />}
          <MetaLine
            numberOfLines={set ? 1 : 0}
            parts={set ? [entry?.state === 'rejected' ? { text: word, tone: 'danger' } : word, ...meta] : meta}
            style={{ flex: 1, minWidth: 0 }}
          />
        </View>
      </View>
    </>
  );
  const rowStyle = {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: t.layout.field,
    minHeight: t.height.action + t.layout.inset - 1,
    paddingHorizontal: t.layout.inset,
    paddingVertical: t.layout.related,
  };
  if (compact && icon)
    return <SheetOption icon={icon} label={info.service} value={compact} onPress={onOpen} navigates />;
  return (
    <PressSurface
      testID={!set && testID ? testID + '-add' : testID}
      feedback="wash"
      accessibilityRole="button"
      accessibilityLabel={set ? label : 'Add ' + info.title + '. ' + label}
      accessibilityHint={set ? 'Opens ' + info.title : undefined}
      onPress={onOpen}
      style={rowStyle}
    >
      {body}
      {set ? (
        <ChevronRight size={t.icon.small} strokeWidth={iconStroke(t.icon.small)} color={c.muted} />
      ) : (
        <Copy muted size="label">
          Add
        </Copy>
      )}
    </PressSurface>
  );
});
