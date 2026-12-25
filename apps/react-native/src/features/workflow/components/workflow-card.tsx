import { usePrintSlot, workflowPlate } from './print-relay';
import { memo, useRef } from 'react';
import { StyleSheet, View, useWindowDimensions } from 'react-native';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { WorkflowPrint } from './workflow-print';
import { Pressable } from '@/components/ui/pressable';
import { PressSurface } from '@/components/ui/design-system/press-surface';
import { usePressFeedback } from '@/components/ui/design-system/press-feedback';
import { TransitionView } from '@/components/ui/design-system/transition-view';
import { useMotionReduced } from '@/components/ui/design-system/use-motion-reduced';
import { Copy, useDesign } from '@/components/ui/design-system/primitives';
import { designTokens as t, iconStroke } from '@/constants/design-tokens';
import { MoreHorizontal, Pin } from '@/constants/icons';
import { withOpacity } from '@/utils/color';
import type { LibraryEntry } from '../utils/studio-library';
import { workflowRowHint } from '../utils/workflow-usage';

interface Props {
  revision?: string;
  entry: LibraryEntry;
  kind: 'compact' | 'featured' | 'pair';
  height?: number;
  onOpen: (entry: LibraryEntry) => void;
  onManage: (entry: LibraryEntry) => void;
  onImageError: (url: string) => void;
}
const tile = 48;

function Title({ entry, featured }: { entry: LibraryEntry; featured?: boolean }) {
  const c = useDesign();
  const { width } = useWindowDimensions();
  const small = width < t.navigation.compactWidth;
  const heroTitle = small
    ? t.studio.shortTitle
    : entry.record.name.length > 15 || entry.detail
      ? t.studio.longTitle
      : t.studio.title;
  const color = featured ? c.onMedia : c.ink;
  return (
    <View style={{ flexShrink: 1, minWidth: 0, gap: t.layout.badgeY }}>
      {featured && entry.lastOpened && (
        <Copy size="metadata" style={{ color }}>
          Last opened
        </Copy>
      )}
      <Copy
        numberOfLines={2}
        ellipsizeMode="tail"
        size={featured ? 'display' : 'section'}
        style={{
          fontFamily: featured || small ? t.font.medium : t.font.semibold,
          color,
          ...(featured ? heroTitle : small ? t.studio.compact : undefined),
        }}
      >
        {entry.record.name}
      </Copy>
      {!!entry.detail && (
        <Copy size="metadata" numberOfLines={2} style={{ color: featured ? c.onMedia : c.secondary }}>
          {entry.detail}
        </Copy>
      )}
    </View>
  );
}

function WorkflowCardContent({ entry, kind, height, onOpen, onManage, onImageError, revision }: Props) {
  const { record, label, cover, detail } = entry;
  const c = useDesign();
  const featured = kind === 'featured';
  const manage = () => onManage(entry);
  const box = useRef<View>(null);
  const key = workflowPlate(record.serverId, record.id, revision);
  const pattern = cover ? undefined : record.id;
  const radius = kind === 'compact' ? t.radius.control : featured ? t.layout.section : t.studio.corner;
  const print = usePrintSlot('shelf', key, cover, box, radius, { featured, pattern });
  const trigger = {
    testID: 'workflow-card-' + record.id,
    accessibilityRole: 'button' as const,
    accessibilityLabel:
      'Open ' +
      [label, featured && entry.lastOpened && 'Last opened', entry.pinned && 'Pinned'].filter(Boolean).join(', '),
    accessibilityHint: workflowRowHint(
      record.addMethod === 'server-sync' ? 'Server' : 'Imported',
      record.lastUsed,
      detail,
    ),
    onPress: () => {
      if (!print.context) onOpen(entry);
      else print.context.enter({ place: 'shelf', id: key, uri: cover, pattern }, () => onOpen(entry));
    },
    onLongPress: manage,
  };
  const image = cover ? (
    <Image
      key={cover}
      accessible={false}
      source={{ uri: cover }}
      style={StyleSheet.absoluteFill}
      contentFit="cover"
      contentPosition={{ top: '47%', left: '50%' }}
      cachePolicy="memory-disk"
      onDisplay={print.loaded}
      onError={() => {
        print.failed();
        onImageError(cover);
      }}
    />
  ) : (
    <WorkflowPrint id={record.id} />
  );
  const more = (
    <PressSurface
      testID={'workflow-actions-' + record.id}
      accessibilityRole="button"
      accessibilityLabel={'Manage ' + label}
      onPress={manage}
      feedback="wash"
      radius={t.radius.pill}
      style={{ width: t.height.touch, height: t.height.touch, alignItems: 'center', justifyContent: 'center' }}
    >
      <MoreHorizontal size={t.icon.nav} color={featured ? c.onMedia : c.ink} strokeWidth={iconStroke(t.icon.nav)} />
    </PressSurface>
  );
  if (kind === 'compact')
    return (
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: t.layout.related,
          marginHorizontal: -t.layout.related,
        }}
      >
        <PressSurface
          {...trigger}
          feedback="row"
          outerStyle={{ flex: 1, minWidth: 0 }}
          style={{
            minHeight: 74,
            flexDirection: 'row',
            alignItems: 'center',
            gap: t.layout.inset,
          }}
        >
          <View
            ref={box}
            collapsable={false}
            style={{
              opacity: print.covered ? 0 : 1,
              width: tile,
              height: tile,
              backgroundColor: c.well,
              borderRadius: t.radius.control,
              overflow: 'hidden',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            {print.register}
            {image}
          </View>
          <Title entry={entry} />
        </PressSurface>
        {more}
      </View>
    );
  return (
    <CoverCard hidden={print.covered} entry={entry} height={height} featured={featured} more={more} trigger={trigger}>
      {print.register}
      <View ref={box} collapsable={false} pointerEvents="none" style={StyleSheet.absoluteFill}>
        {image}
      </View>
      {entry.pinned && (
        <View
          pointerEvents="none"
          style={{
            position: 'absolute',
            top: featured ? t.layout.inset : 11,
            left: featured ? t.layout.inset : 11,
            width: 27,
            height: 27,
            alignItems: 'center',
            justifyContent: 'center',
            borderRadius: t.radius.pill,
            backgroundColor: withOpacity(c.onMedia, 0.875),
          }}
        >
          <Pin size={t.icon.control} color={t.studio.pinInk} />
        </View>
      )}
    </CoverCard>
  );
}

function CoverCard({
  hidden,
  entry,
  height,
  featured,
  more,
  trigger,
  children,
}: {
  hidden: boolean;
  entry: LibraryEntry;
  height?: number;
  featured: boolean;
  more: React.ReactNode;
  children: React.ReactNode;
  trigger: {
    testID: string;
    accessibilityRole: 'button';
    accessibilityLabel: string;
    accessibilityHint: string;
    onPress: () => void;
    onLongPress: () => void;
  };
}) {
  const c = useDesign();
  const press = usePressFeedback();
  const reduced = useMotionReduced();
  const radius = featured ? t.layout.section : t.studio.corner;
  const { width } = useWindowDimensions();
  const small = width < t.navigation.compactWidth;
  const tone = t.studio.printShadow;
  return (
    <TransitionView
      animate={{
        scale: press.pressed && !reduced ? 0.977 : 1,
        opacity: press.pressed && reduced ? t.opacity.pressed : 1,
      }}
      transition={{ duration: reduced ? 0 : 210, easing: 'enter' }}
      style={{ flex: 1, minWidth: 0 }}
    >
      <View style={{ opacity: hidden ? 0 : 1 }}>
        <Pressable
          {...trigger}
          onPressIn={press.onPressIn}
          onPressOut={press.onPressOut}
          style={
            featured
              ? {
                  minHeight: height,
                  justifyContent: 'flex-end',
                  borderRadius: radius,
                  overflow: 'hidden',
                  backgroundColor: c.well,
                }
              : undefined
          }
        >
          {featured ? (
            <>
              {children}
              <LinearGradient
                pointerEvents="none"
                colors={[withOpacity(tone, 0), withOpacity(tone, 0.3), withOpacity(tone, 0.72)]}
                locations={[0, 0.46, 1]}
                style={{
                  ...StyleSheet.absoluteFill,
                  top: entry.detail ? '12%' : entry.record.name.length > 15 ? '30%' : t.studio.shadowTop,
                }}
              />
              <View
                style={{
                  paddingLeft: small ? t.layout.inset : t.layout.gutter,
                  paddingRight: t.height.touch + t.layout.section,
                  paddingBottom: small ? t.studio.gap : t.studio.captionInset,
                  paddingTop: t.layout.section,
                }}
              >
                <Title entry={entry} featured />
              </View>
            </>
          ) : (
            <>
              <View
                style={{
                  width: '100%',
                  aspectRatio: 1.12,
                  overflow: 'hidden',
                  borderRadius: radius,
                  backgroundColor: c.well,
                }}
              >
                {children}
              </View>
              <View
                style={{
                  minHeight: t.height.touch,
                  justifyContent: 'center',
                  paddingRight: t.height.touch - t.layout.label,
                  paddingVertical: t.layout.label,
                }}
              >
                <Title entry={entry} />
              </View>
            </>
          )}
        </Pressable>
        <View
          style={{
            position: 'absolute',
            bottom: featured ? (small ? 9 : t.studio.gap) : 0,
            right: featured ? (small ? t.layout.badgeX : t.layout.rowY) : -t.layout.related,
          }}
        >
          {more}
        </View>
      </View>
    </TransitionView>
  );
}
export const WorkflowCard = memo(WorkflowCardContent);
