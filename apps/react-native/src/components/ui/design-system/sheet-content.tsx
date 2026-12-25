import React from 'react';
import {
  AccessibilityInfo,
  Linking,
  Platform,
  StyleSheet,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { Image } from 'expo-image';
import { MotiView } from 'moti';
import { Easing, ReduceMotion } from 'react-native-reanimated';
import { ArrowUpRight, Check, ChevronRight, Copy as CopyIcon, ExternalLink, type PortalIcon } from '@/constants/icons';
import { designTokens as t, iconStroke, type TypeSize } from '@/constants/design-tokens';
import { View as Box } from '@/components/ui/view';
import { NativeText as Text } from '@/components/ui/text/native-text';
import { RotatingSpinner } from '@/components/ui/rotating-spinner';
import { displayUrl } from '@/utils/format';
import { showToast } from '@/utils/toast';
import { spoken } from '@/utils/spoken';
import { Action, Copy, useDesign } from './primitives';
import { PressSurface } from './press-surface';
import { TransitionView } from './transition-view';
import { duration } from './motion-rules';
import { useMotionReduced } from './use-motion-reduced';
import {
  metaSegments,
  previewRows,
  progressPercent,
  propertyLabel,
  spokenMeta,
  tailLines,
  type MetaPart,
  type ProgressState,
} from './sheet-content-rules';

export type { MetaPart, ProgressState } from './sheet-content-rules';
export { contentGroupRow } from './sheet-content-rules';

/**
 * What goes inside a sheet: the identity tile, property lists,
 * sections, item lists, progress lines, code blocks and the loading states. overlays.tsx owns the sheet's
 * chrome; these blocks sit in its content column.
 */

const s = t.sheetContent;

/** Mono caps: section labels and a code block's head. */
const capsStyle = { textTransform: 'uppercase', letterSpacing: s.capsTracking } as const;

/**
 * One meta line: words and names in sans, values in mono (decision 6), joined with ` · `. A nested span picks
 * its own face (NativeText resolves one per span), so each names its family rather than inheriting it.
 */
export function MetaLine({
  parts,
  size = 'metadata',
  numberOfLines = 1,
  style,
}: {
  parts: (MetaPart | null | undefined | false)[];
  size?: TypeSize;
  numberOfLines?: number;
  style?: StyleProp<TextStyle>;
}) {
  const c = useDesign();
  const segments = metaSegments(parts);
  if (!segments.length) return null;
  return (
    <Copy muted size={size} numberOfLines={numberOfLines} style={style}>
      {segments.map((segment, index) => (
        <React.Fragment key={index}>
          {index > 0 ? ' · ' : null}
          <Text
            style={{
              ...(segment.mono ? { fontFamily: t.font.mono, fontVariant: ['tabular-nums'] } : null),
              ...(segment.tone ? { color: segment.tone === 'danger' ? c.danger : c.warning } : null),
            }}
          >
            {segment.text}
          </Text>
        </React.Fragment>
      ))}
    </Copy>
  );
}

/**
 * The thing's tile: its thumbnail, or a glyph in `secondary` on `raised`. 44 beside a title (the identity
 * header), 36 in an item row. Decorative: the name beside it says what it is.
 */
export function IdentityTile({
  icon: Icon,
  image,
  size = 'regular',
}: {
  icon?: PortalIcon;
  image?: string;
  size?: 'regular' | 'compact';
}) {
  const c = useDesign();
  const side = size === 'compact' ? s.compactTile : s.tile;
  const glyph = size === 'compact' ? t.icon.medium : t.icon.large;
  return (
    <Box
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{
        width: side,
        height: side,
        borderRadius: t.radius.choiceThumb,
        backgroundColor: c.well,
        alignItems: 'center',
        justifyContent: 'center',
        overflow: 'hidden',
        flexShrink: 0,
      }}
    >
      {image ? (
        <Image source={{ uri: image }} style={{ width: side, height: side }} contentFit="cover" />
      ) : Icon ? (
        <Icon size={glyph} strokeWidth={iconStroke(glyph)} color={c.secondary} />
      ) : null}
    </Box>
  );
}

/** A value still loading: a breathing `line` bar in the value's place, hidden from assistive tech. */
export function Skeleton({ width = s.skeletonWidth }: { width?: number }) {
  const c = useDesign();
  const reduced = useMotionReduced();
  return (
    <MotiView
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      from={{ opacity: 1 }}
      animate={{ opacity: reduced ? 1 : t.opacity.disabled }}
      transition={{
        type: 'timing',
        duration: reduced ? 0 : t.motion.breathe / 2,
        reduceMotion: reduced ? ReduceMotion.Always : ReduceMotion.Never,
        easing: Easing.inOut(Easing.quad),
        loop: !reduced,
      }}
      style={{ width, height: s.skeletonHeight, borderRadius: t.radius.small, backgroundColor: c.line }}
    />
  );
}

/**
 * The one container every group of content uses, on pages and in sheets alike: a
 * filled `card` with inset rules between its rows. Edges are for controls;
 * a group reads by its fill, which sits on the `paper` of a page or a sheet in both themes.
 */
export function ContentGroup({ children, testID }: React.PropsWithChildren<{ testID?: string }>) {
  const c = useDesign();
  const rows = React.Children.toArray(children).filter(React.isValidElement);
  return (
    <Box testID={testID} style={{ backgroundColor: c.card, borderRadius: t.radius.panel, overflow: 'hidden' }}>
      {rows.map((row, index) => (
        <Box key={row.key ?? index}>
          {row}
          {index > 0 && (
            <Box
              pointerEvents="none"
              style={{
                position: 'absolute',
                top: 0,
                left: t.layout.inset,
                right: t.layout.inset,
                height: StyleSheet.hairlineWidth,
                backgroundColor: c.subtle,
              }}
            />
          )}
        </Box>
      ))}
    </Box>
  );
}

type FactLayout = 'normal' | 'stacked' | 'spread' | 'facts' | 'details';
const PropertyLayout = React.createContext<FactLayout>('normal');

/** A property list: label / value facts in one content group. */
export function PropertyList({
  children,
  columns,
  layout = 'normal',
  testID,
}: React.PropsWithChildren<{ layout?: FactLayout; columns?: [string, string]; testID?: string }>) {
  const c = useDesign();
  if (layout !== 'normal' && !columns)
    return (
      <PropertyLayout.Provider value={layout}>
        <Box testID={testID} style={{ gap: layout === 'stacked' ? t.layout.related : 0 }}>
          {children}
        </Box>
      </PropertyLayout.Provider>
    );
  return (
    <ContentGroup testID={testID}>
      {columns ? (
        <Box
          key="columns"
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            minHeight: t.height.small,
            paddingHorizontal: t.layout.rowX,
            gap: t.layout.field,
          }}
        >
          <Box style={{ width: s.labelColumn }} />
          {columns.map((column) => (
            <Copy key={column} mono size="metadata" style={{ flex: 1, color: c.muted, ...capsStyle }}>
              {column}
            </Copy>
          ))}
        </Box>
      ) : null}
      {children}
    </ContentGroup>
  );
}

type PropertyAction =
  | { kind: 'copy'; label: string; value: string }
  | { kind: 'open'; label: string; value: string }
  | { kind: 'navigate'; label: string; onPress: () => void };

const ACTION_ICON: Record<PropertyAction['kind'], PortalIcon> = {
  copy: CopyIcon,
  open: ArrowUpRight,
  navigate: ChevronRight,
};

function writeClipboard(value: string) {
  return Clipboard.setStringAsync(value).catch(() => false);
}

/** A menu that closes on selection reports its result on the page. */
export async function copyValue(value: string) {
  if (await writeClipboard(value)) showToast.success('Copied');
  else showToast.error('Could not copy');
}

/** Each Copy control owns its verdict. A second successful write restarts its Check. */
function useCopyFeedback(value?: string) {
  const [result, setResult] = React.useState<{ value: string; ok: boolean }>();
  const verdict = result?.value === value ? result : undefined;
  const message = verdict ? (verdict.ok ? 'Copied' : 'Could not copy') : '';
  React.useEffect(() => {
    if (!verdict) return;
    if (Platform.OS !== 'web') AccessibilityInfo.announceForAccessibilityWithOptions(message, { queue: true });
    if (!verdict.ok) return;
    const timeout = setTimeout(() => setResult(undefined), t.motion.feedbackHold);
    return () => clearTimeout(timeout);
  }, [message, verdict]);
  const copy = async () => {
    if (value !== undefined) setResult({ value, ok: await writeClipboard(value) });
  };
  const feedback = (
    <>
      {verdict && !verdict.ok && <Copy size="label">Could not copy. Try again.</Copy>}
      {Platform.OS === 'web' && (
        <Text className="sr-only" accessibilityLiveRegion="polite">
          {message}
        </Text>
      )}
    </>
  );
  return { copy, copied: verdict?.ok, feedback };
}

/**
 * One fact: a muted label in the 88-point column, then the value on one line. Machine values are mono; paths,
 * URLs and hashes truncate in the middle. At most one trailing action (Copy, Open or ›); tapping the row runs
 * it, and a long press on an Open row copies. Unknown says why; loading draws a skeleton.
 */
export function Property({
  label,
  value,
  value2,
  mono = false,
  truncate = 'end',
  unknown,
  loading = false,
  action,
  accessibilityValue,
  testID,
}: {
  label: string;
  value?: React.ReactNode;
  /** The second column of a compare list. */
  value2?: React.ReactNode;
  mono?: boolean;
  truncate?: 'end' | 'middle';
  /** Why the value isn't known, shown after "Unknown". */
  unknown?: string;
  loading?: boolean;
  action?: PropertyAction;
  /** What the value says, when `value` isn't a plain string. */
  accessibilityValue?: string;
  testID?: string;
}) {
  const c = useDesign();
  const { copy, copied, feedback } = useCopyFeedback(action && action.kind !== 'navigate' ? action.value : undefined);
  const text = typeof value === 'string' ? value : accessibilityValue;
  const known = value !== undefined && value !== null && value !== '';
  const layout = React.useContext(PropertyLayout);
  // Full links are readable and selectable. Their actions get separate targets below the value.
  const details = layout === 'details' && value2 === undefined;
  const stacked = details || (layout === 'stacked' && value2 === undefined);
  const spread = layout === 'spread' && value2 === undefined;
  const facts = layout === 'facts' && value2 === undefined;
  const cell = (content: React.ReactNode) =>
    typeof content === 'string' ? (
      <Copy
        size={mono ? 'label' : 'body'}
        mono={mono}
        numberOfLines={spread || facts ? undefined : 1}
        ellipsizeMode={truncate === 'middle' ? 'middle' : 'tail'}
        style={{
          flex: 1,
          minWidth: 0,
          ...(facts && !mono ? t.studio.compact : undefined),
          ...(spread ? { textAlign: 'right' } : undefined),
        }}
      >
        {content}
      </Copy>
    ) : (
      <Box style={{ flex: 1, minWidth: 0 }}>{content}</Box>
    );
  const body = stacked ? (
    <Box style={{ flex: 1, minWidth: 0, gap: t.layout.label }}>
      <Copy size="label" muted>
        {label}
      </Copy>
      {loading ? (
        <Skeleton />
      ) : known ? (
        typeof value === 'string' ? (
          <Copy selectable={details || !action} style={{ fontFamily: t.font.medium }}>
            {value}
          </Copy>
        ) : (
          value
        )
      ) : (
        <Copy muted>{unknown ?? 'Not reported'}</Copy>
      )}
    </Box>
  ) : (
    <>
      <Copy
        size="label"
        muted
        numberOfLines={facts ? undefined : 1}
        style={{ width: facts ? s.labelColumn - t.layout.field : s.labelColumn }}
      >
        {label}
      </Copy>
      {loading ? (
        <Box style={{ flex: 1, minWidth: 0 }}>
          <Skeleton />
        </Box>
      ) : known ? (
        cell(value)
      ) : (
        <Copy muted numberOfLines={1} style={{ flex: 1, minWidth: 0 }}>
          {unknown ? `Unknown · ${unknown}` : 'Unknown'}
        </Copy>
      )}
      {value2 !== undefined ? cell(value2) : null}
    </>
  );
  const rowStyle: ViewStyle = {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: t.height.touch,
    paddingLeft: stacked ? 0 : t.layout.rowX,
    paddingRight: stacked || action ? 0 : t.layout.rowX,
    gap: t.layout.field,
    ...(details && {
      paddingVertical: t.layout.rowY,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: c.subtle,
    }),
    ...(facts
      ? {
          alignItems: 'flex-start',
          paddingLeft: 0,
          paddingRight: 0,
          paddingVertical: t.layout.related,
          minHeight: action ? t.height.touch : 0,
        }
      : undefined),
    ...(spread
      ? {
          minHeight: s.itemRow,
          paddingLeft: 0,
          paddingRight: 0,
          paddingVertical: t.layout.related,
          borderTopWidth: StyleSheet.hairlineWidth,
          borderTopColor: c.line,
        }
      : undefined),
  };
  const spokenRow = propertyLabel(label, { value: known ? text : undefined, loading, unknown });
  if (!action || loading) {
    return (
      <Box
        testID={testID}
        accessible
        accessibilityLabel={spokenRow}
        accessibilityState={loading ? { busy: true } : undefined}
        style={rowStyle}
      >
        {body}
      </Box>
    );
  }
  const onPress =
    action.kind === 'copy'
      ? copy
      : action.kind === 'open'
        ? () => Linking.openURL(action.value).catch(() => showToast.error('Couldn’t open the link'))
        : action.onPress;
  const Icon = copied ? Check : details && action.kind === 'open' ? ExternalLink : ACTION_ICON[action.kind];
  if (details) {
    return (
      <>
        <Box style={rowStyle}>{body}</Box>
        <ItemRow
          testID={testID}
          flat
          quiet
          title={action.label}
          titleLines={0}
          leading={{ icon: Icon }}
          accessibilityRole={action.kind === 'open' ? 'link' : 'button'}
          onPress={onPress}
          onLongPress={action.kind === 'open' ? copy : undefined}
        />
        {feedback}
      </>
    );
  }
  return (
    <>
      <PressSurface
        testID={testID}
        accessibilityRole={action.kind === 'open' ? 'link' : 'button'}
        accessibilityLabel={action.label}
        accessibilityHint={spoken(spokenRow, action.kind === 'open' ? action.value : undefined)}
        onPress={onPress}
        onLongPress={action.kind === 'open' ? copy : undefined}
        style={rowStyle}
      >
        {body}
        <Box style={{ width: t.height.touch, height: t.height.touch, alignItems: 'center', justifyContent: 'center' }}>
          <Icon size={t.icon.small} strokeWidth={iconStroke(t.icon.small)} color={c.secondary} />
        </Box>
      </PressSurface>
      {feedback}
    </>
  );
}

/**
 * A link value: host in ink, path muted, truncated in the middle so the file or repo stays visible. A GitHub
 * or Hugging Face page reads as `owner/repo`; pass `full` for the whole host and path (a download link).
 */
export function LinkValue({ url, full = false }: { url: string; full?: boolean }) {
  const c = useDesign();
  const shown = displayUrl(url);
  return (
    <Copy mono size="label" numberOfLines={1} ellipsizeMode="middle">
      {full ? (
        <>
          {shown.host}
          <Text style={{ color: c.muted, fontFamily: t.font.mono }}>{shown.path}</Text>
        </>
      ) : (
        shown.short
      )}
    </Copy>
  );
}

/**
 * A group in a sheet: a heading with its count, an optional bulk text action at its end, then the
 * content 8 below. Sections stand 24 apart (the sheet's 12, plus 12 here). With no content, one muted line.
 */
export function SheetSection({
  title,
  caption = false,
  count,
  action,
  empty,
  children,
  testID,
}: React.PropsWithChildren<{
  title: string;
  caption?: boolean;
  count?: number | string;
  action?: { label: string; onPress: () => void };
  empty?: string;
  testID?: string;
}>) {
  const c = useDesign();
  const hasContent = React.Children.toArray(children).some(Boolean);
  return (
    <Box testID={testID} style={{ gap: t.layout.related, marginTop: caption ? 0 : t.layout.field }}>
      <Box style={{ flexDirection: 'row', alignItems: 'center', gap: t.layout.related, minHeight: t.leading.label }}>
        <Copy
          accessibilityRole="header"
          size={caption ? 'label' : 'section'}
          numberOfLines={2}
          style={{
            flexShrink: 1,
            color: caption ? c.secondary : c.ink,
            fontWeight: caption ? '500' : '600',
            paddingLeft: caption ? 0 : t.layout.label,
          }}
        >
          {count !== undefined ? `${title}  ${count}` : title}
        </Copy>
        {action ? (
          <Box style={{ marginLeft: 'auto', marginVertical: -(t.height.touch - t.leading.label) / 2 }}>
            <Action kind="text" small onPress={action.onPress}>
              {action.label}
            </Action>
          </Box>
        ) : null}
      </Box>
      {hasContent ? (
        children
      ) : empty ? (
        <Copy size="label" muted>
          {empty}
        </Copy>
      ) : null}
    </Box>
  );
}

type Leading = React.ReactNode | { index: number | string } | { icon: PortalIcon };

function isIndex(leading: Leading): leading is { index: number | string } {
  return typeof leading === 'object' && leading !== null && 'index' in leading;
}
function isIcon(leading: Leading): leading is { icon: PortalIcon } {
  return typeof leading === 'object' && leading !== null && 'icon' in leading && !React.isValidElement(leading);
}

/**
 * A node's `#id` beside its title (sheets.md §4.3): small, mono and muted, so the title still reads first. It
 * keeps its full width; the title gives way.
 */
export function IdTag({ children }: { children: string }) {
  return (
    <Copy mono size="metadata" muted numberOfLines={1} style={{ flexShrink: 0 }}>
      {children}
    </Copy>
  );
}

/**
 * One row of an item list: an optional leading index, glyph or tile; the title (Medium, one line) with an
 * optional `#id` beside it, and one meta line; a trailing chevron, time or action. 52 high with two lines, 44
 * with one.
 */
export function ItemRow({
  title,
  titleLines = 1,
  idTag,
  meta,
  metaLines,
  leading,
  trailing,
  chevron,
  onPress,
  accessibilityLabel,
  accessibilityRole = 'button',
  onLongPress,
  flat = false,
  quiet = false,
  mono = false,
  testID,
}: {
  title: string;
  titleLines?: number;
  /** A node's `#12`, shown beside the title. */
  idTag?: string | null;
  metaLines?: number;
  meta?: (MetaPart | null | undefined | false)[];
  leading?: Leading;
  /** A trailing time or one small action; its own button keeps the row's 12 inset. */
  trailing?: React.ReactNode;
  /** The row opens a further step or sheet. */
  chevron?: boolean;
  onPress?: () => void;
  accessibilityLabel?: string;
  accessibilityRole?: 'button' | 'link';
  onLongPress?: () => void;
  /** Regular weight, for a row that stands for others ("All 14 nodes"). */
  quiet?: boolean;
  /** A full-width action on the sheet itself, with no extra icon tile. */
  flat?: boolean;
  /** A machine name as the title (a variable's `NANOGPT_API_KEY`): mono, as values are. */
  mono?: boolean;
  testID?: string;
}) {
  const c = useDesign();
  const titleFont = mono ? t.font.mono : quiet ? undefined : t.font.medium;
  const hasMeta = metaSegments(meta).length > 0;
  const content = (
    <>
      {leading !== undefined && leading !== null ? (
        isIndex(leading) ? (
          <Copy mono size="metadata" muted style={{ width: s.indexColumn }}>
            {String(leading.index)}
          </Copy>
        ) : isIcon(leading) ? (
          flat ? (
            <leading.icon size={t.icon.large} color={c.secondary} strokeWidth={iconStroke(t.icon.large)} />
          ) : (
            <IdentityTile icon={leading.icon} size="compact" />
          )
        ) : (
          leading
        )
      ) : null}
      <Box style={{ flex: 1, minWidth: 0, gap: t.layout.badgeY }}>
        {idTag ? (
          <Box style={{ flexDirection: 'row', alignItems: 'baseline', gap: t.layout.status }}>
            <Copy numberOfLines={1} style={[{ flexShrink: 1 }, titleFont ? { fontFamily: titleFont } : undefined]}>
              {title}
            </Copy>
            <IdTag>{idTag}</IdTag>
          </Box>
        ) : (
          <Copy numberOfLines={titleLines} style={titleFont ? { fontFamily: titleFont } : undefined}>
            {title}
          </Copy>
        )}
        {hasMeta ? <MetaLine size="label" parts={meta!} numberOfLines={metaLines} /> : null}
      </Box>
      {trailing}
      {chevron ? <ChevronRight size={t.icon.small} strokeWidth={iconStroke(t.icon.small)} color={c.muted} /> : null}
    </>
  );
  const style: ViewStyle = {
    flexDirection: 'row',
    alignItems: 'center',
    gap: t.layout.field,
    minHeight: flat ? t.sheet.option : hasMeta ? s.itemRow : t.height.touch,
    paddingHorizontal: flat ? 0 : t.layout.inset,
    paddingVertical: t.layout.rowY,
  };
  const label = accessibilityLabel ?? (idTag ? spoken(title, idTag) : title);
  const hint = spokenMeta(meta) || undefined;
  if (!onPress) {
    return (
      <Box testID={testID} accessible={!trailing} accessibilityLabel={label} accessibilityHint={hint} style={style}>
        {content}
      </Box>
    );
  }
  return (
    <PressSurface
      testID={testID}
      accessibilityRole={accessibilityRole}
      accessibilityLabel={label}
      accessibilityHint={hint}
      onLongPress={onLongPress}
      onPress={onPress}
      style={style}
    >
      {content}
    </PressSurface>
  );
}

/**
 * Rows in one content group. Past `limit` rows the list shows the first `limit` and a
 * "More" row (`moreLabel`, e.g. "All 14 nodes") that opens them all. `loading` draws that many skeleton rows.
 */
export function ItemList({
  children,
  limit = s.previewRows,
  moreLabel,
  onMore,
  loading,
  testID,
}: React.PropsWithChildren<{
  limit?: number;
  moreLabel?: string;
  onMore?: () => void;
  loading?: number;
  testID?: string;
}>) {
  if (loading) {
    return (
      <Box accessible accessibilityLabel="Loading" accessibilityState={{ busy: true }}>
        <ContentGroup testID={testID}>
          {Array.from({ length: loading }, (_, index) => (
            <Box
              key={index}
              style={{
                minHeight: s.itemRow,
                paddingHorizontal: t.layout.rowX,
                justifyContent: 'center',
                gap: t.layout.related,
              }}
            >
              <Skeleton width={s.skeletonWidth * 2} />
              <Skeleton />
            </Box>
          ))}
        </ContentGroup>
      </Box>
    );
  }
  const rows = React.Children.toArray(children).filter(React.isValidElement);
  const { shown, more } = previewRows(rows.length, onMore ? limit : rows.length);
  return (
    <ContentGroup testID={testID}>
      {rows.slice(0, shown)}
      {more ? <ItemRow key="more" quiet chevron title={moreLabel ?? 'Show all'} onPress={onMore} /> : null}
    </ContentGroup>
  );
}

const DOT = 7;

/**
 * A lifecycle line: the status dot, the state word, the detail at the row's end, and when the total is known a
 * 3-point bar. Running breathes (Reduce Motion holds it still); failed says so in danger.
 */
export function ProgressLine({
  state,
  label,
  detail,
  progress,
  sub,
  resetKey,
  testID,
}: {
  state: ProgressState;
  label: string;
  detail?: MetaPart[];
  /** 0–1, only when the total is known. */
  progress?: number;
  sub?: MetaPart[];
  /**
   * The task or step the bar measures. The bar eases forward to each newer value over `motion.progress`; a new
   * `resetKey` (a new job, the next node) starts it from its value at once instead of sliding back.
   */
  resetKey?: string | number;
  testID?: string;
}) {
  const c = useDesign();
  const reduced = useMotionReduced();
  const breathing = state === 'running' && !reduced;
  // Running is neutral; amber only when the user must act (sheets.md §3.5).
  const fill =
    state === 'ready'
      ? c.ready
      : state === 'running'
        ? c.secondary
        : state === 'degraded'
          ? c.warning
          : state === 'failed'
            ? c.danger
            : null;
  const percent = progressPercent(progress);
  return (
    <Box
      testID={testID}
      accessible
      accessibilityRole={percent !== undefined ? 'progressbar' : undefined}
      accessibilityLabel={spoken(label, spokenMeta(detail), spokenMeta(sub))}
      aria-valuemin={percent !== undefined ? 0 : undefined}
      aria-valuemax={percent !== undefined ? 100 : undefined}
      aria-valuenow={percent}
      accessibilityLiveRegion="polite"
      style={{ gap: t.layout.status }}
    >
      <Box style={{ flexDirection: 'row', alignItems: 'center', gap: t.layout.status }}>
        <MotiView
          from={{ opacity: 1 }}
          animate={{ opacity: breathing ? t.opacity.disabled : 1 }}
          transition={{
            type: 'timing',
            duration: reduced ? 0 : t.motion.breathe / 2,
            reduceMotion: reduced ? ReduceMotion.Always : ReduceMotion.Never,
            easing: Easing.inOut(Easing.quad),
            loop: breathing,
          }}
        >
          <Box
            style={{
              width: DOT,
              height: DOT,
              borderRadius: DOT / 2,
              backgroundColor: fill ?? 'transparent',
              borderWidth: fill ? 0 : 1,
              borderColor: state === 'offline' ? c.boundary : c.muted,
            }}
          />
        </MotiView>
        <Copy
          size="label"
          numberOfLines={1}
          style={{ fontFamily: t.font.medium, flexShrink: 0, ...(state === 'failed' ? { color: c.danger } : null) }}
        >
          {label}
        </Copy>
        {detail ? <MetaLine parts={detail} style={{ flex: 1, minWidth: 0, textAlign: 'right' }} /> : null}
      </Box>
      {percent !== undefined ? (
        <Box style={{ height: s.progressBar, backgroundColor: c.line, overflow: 'hidden' }}>
          {/* Replace just the fill when motion stops. A running CSS transition could otherwise
              continue to its old target after the duration changes, even with no new data. */}
          <TransitionView
            key={reduced ? 'still' : 'progress-' + resetKey}
            testID="progress-fill"
            animate={{ width: `${percent}%` }}
            transition={{ duration: duration('progress', reduced), easing: 'standard' }}
            style={{
              height: s.progressBar,
              backgroundColor: state === 'running' ? c.secondary : c.ink,
            }}
          />
        </Box>
      ) : null}
      {sub ? <MetaLine parts={sub} /> : null}
    </Box>
  );
}

/**
 * Monospace text in a content group (a `card`, no outline): a head strip (mono caps title and count, Copy), then the text, wrapped
 * and selectable. Lines the source marks as errors are danger. With `previewLines` it shows that many of the
 * last lines and a row that opens the whole text.
 */
export function CodeBlock({
  title,
  count,
  text,
  previewLines,
  isError,
  onShowAll,
  showAllLabel = 'Show full log',
}: {
  title: string;
  count?: string;
  text: string;
  previewLines?: number;
  isError?: (line: string) => boolean;
  onShowAll?: () => void;
  showAllLabel?: string;
}) {
  const c = useDesign();
  const { copy, copied, feedback } = useCopyFeedback(text);
  const preview = previewLines ? tailLines(text, previewLines) : { text, hidden: 0 };
  const lines = preview.text.split('\n');
  return (
    <Box
      accessibilityLabel={spoken(title, count)}
      style={{ backgroundColor: c.card, borderRadius: t.radius.panel, overflow: 'hidden' }}
    >
      <Box
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          minHeight: t.height.control,
          paddingLeft: t.layout.rowX,
          borderBottomWidth: 1,
          borderBottomColor: c.line,
          gap: t.layout.related,
        }}
      >
        <Copy mono size="metadata" numberOfLines={1} style={{ flex: 1, color: c.muted, ...capsStyle }}>
          {count ? `${title} · ${count}` : title}
        </Copy>
        <Action kind="text" small icon={copied ? Check : CopyIcon} label={`Copy ${title.toLowerCase()}`} onPress={copy}>
          Copy
        </Action>
      </Box>
      {feedback}
      <Copy
        selectable
        mono
        size="metadata"
        style={{ color: c.secondary, paddingHorizontal: t.layout.rowX, paddingVertical: t.layout.rowY }}
      >
        {lines.map((line, index) => (
          <React.Fragment key={index}>
            {index > 0 ? '\n' : null}
            {isError?.(line) ? <Text style={{ color: c.danger, fontFamily: t.font.mono }}>{line}</Text> : line}
          </React.Fragment>
        ))}
      </Copy>
      {preview.hidden > 0 && onShowAll ? (
        <Box style={{ borderTopWidth: 1, borderTopColor: c.line }}>
          <ItemRow quiet chevron title={showAllLabel} onPress={onShowAll} />
        </Box>
      ) : null}
    </Box>
  );
}

/** Loading with no known shape: a 16-point ring and the running verb, at the top of the content. */
export function SheetLoading({ label, testID }: { label: string; testID?: string }) {
  const c = useDesign();
  return (
    <Box
      testID={testID}
      accessible
      accessibilityLabel={label}
      accessibilityState={{ busy: true }}
      style={{ flexDirection: 'row', alignItems: 'center', gap: t.layout.related, paddingVertical: t.layout.inset }}
    >
      <RotatingSpinner size={t.icon.control} color={c.muted} />
      <Copy muted>{label}</Copy>
    </Box>
  );
}
