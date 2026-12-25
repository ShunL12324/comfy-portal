import { usePageGutter } from '@/hooks/use-device-layout';
import { designTokens as t } from '@/constants/design-tokens';
import { AppBarActionProvider, Copy, useDesign } from '@/components/ui/design-system/primitives';
import { Heading } from '@/components/ui/heading';
import { View } from '@/components/ui/view';
import { useRouter } from 'expo-router';
import { Platform, useWindowDimensions } from 'react-native';
import { ChevronLeft } from '@/constants/icons';
import { BarIcon } from '@/components/ui/design-system/bar-actions';
import { useState, type ReactNode } from 'react';
import { appBarHeight } from '@/components/ui/design-system/touch';

interface AppBarProps {
  /** A pushed page centres its title on iOS and left-aligns on Android. */
  title: string;
  /**
   * A centred title's summary under it (Servers: "2 of 3 online"). A pushed page names its parent in its own
   * context line under the bar instead: metadata, muted, on the content edge (sheets.md §10.2).
   */
  subtitle?: string;
  showBack?: boolean;
  /** Replaces the default back (pop the route), e.g. to step back inside a multi-step screen. */
  onBack?: () => void;
  centerTitle?: boolean;
  /** Replaces the title text, e.g. a title that opens a menu. `title` remains its accessible name. */
  titleElement?: ReactNode;
  rightElement?: ReactNode;
  /**
   * Replaces Back, e.g. a selection bar's "Select all". The title then centres between
   * two side slots, as a toolbar with text at both ends lays out.
   */
  leadingElement?: ReactNode;
  centerElement?: ReactNode;
  bottomElement?: ReactNode;
  className?: string;
  showBottomBorder?: boolean;
  /** The bar's id; its side slots take `<testID>-leading` and `<testID>-trailing`. */
  testID?: string;
}

export function AppBar({
  title,
  subtitle,
  showBack,
  onBack,
  centerTitle,
  titleElement,
  rightElement,
  leadingElement,
  centerElement,
  bottomElement,
  className,
  showBottomBorder,
  testID = 'app-bar',
}: AppBarProps) {
  const router = useRouter();
  const c = useDesign();
  const gutter = usePageGutter();
  const goBack = onBack ?? (() => (router.canGoBack() ? router.back() : router.replace('/')));
  // Text at both ends: the side slots share the room the title leaves equally, which keeps it on (or, with
  // sides of unequal width, near) the bar's centre line. They never shrink below their content; the title
  // truncates instead of running under them on a narrow phone.
  const sideSlots = !!leadingElement;
  const sideSlot = { flexGrow: 1, flexShrink: 0, flexBasis: 'auto' } as const;
  const centered = sideSlots || (centerTitle ?? (!!showBack && Platform.OS === 'ios'));
  const titleSize = !centered && !showBack ? 'display' : 'heading';
  const height = appBarHeight(useWindowDimensions());
  const standaloneBack = !sideSlots && showBack && !rightElement;
  // Reserve equal space at both edges when the title is centered.
  const [trailingWidth, setTrailingWidth] = useState<number>();
  const leadingSpan = showBack ? t.height.touch + t.layout.field : 0;
  const trailingSpan = rightElement ? (trailingWidth === undefined ? leadingSpan : trailingWidth + t.layout.field) : 0;
  const balance = centered && !sideSlots ? trailingSpan - leadingSpan : 0;
  return (
    <View
      testID={testID}
      className={className}
      style={{
        backgroundColor: c.paper,
        paddingHorizontal: gutter,
        paddingTop: Math.max(0, (height - t.height.touch) / 2 - t.navigation.lift),
        paddingBottom: Math.min(height - t.height.touch, (height - t.height.touch) / 2 + t.navigation.lift),
        gap: t.layout.field,
        borderBottomWidth: showBottomBorder ? 1 : 0,
        borderColor: c.line,
      }}
    >
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: t.layout.field,
          minHeight: t.height.touch,
          marginHorizontal: sideSlots || showBack ? -t.navigation.backOutset : 0,
        }}
      >
        {sideSlots && (
          <AppBarActionProvider value={true}>
            <View
              testID={`${testID}-leading`}
              style={{ ...sideSlot, flexDirection: 'row', justifyContent: 'flex-start' }}
            >
              {leadingElement}
            </View>
          </AppBarActionProvider>
        )}
        {!sideSlots && showBack && (
          // Keep the hit area inside the parent. Hit targets hang into the gutter so their visible content lines up with the rows.
          <View testID={`${testID}-leading`} style={{ width: t.height.touch, height: t.height.touch }}>
            <BarIcon
              testID={`${testID}-back`}
              icon={ChevronLeft}
              iconSize={standaloneBack ? t.icon.hero : t.icon.large}
              label="Go back"
              onPress={goBack}
            />
          </View>
        )}
        <View
          style={{
            ...(sideSlots ? { flexShrink: 1 } : { flex: 1 }),
            minWidth: 0,
            marginLeft: Math.max(balance, 0),
            marginRight: Math.max(-balance, 0),
            alignItems: centered ? 'center' : 'flex-start',
          }}
        >
          {titleElement ?? (
            <>
              <Heading
                accessibilityRole="header"
                accessibilityLabel={title}
                numberOfLines={1}
                ellipsizeMode="tail"
                style={{
                  maxWidth: '100%',
                  fontFamily: t.font.titleSemibold,
                  fontWeight: '400',
                  fontSize: t.type[titleSize],
                  lineHeight: t.leading[titleSize],
                  letterSpacing: t.tracking[titleSize],
                  color: c.ink,
                }}
              >
                {title}
              </Heading>
              {!!subtitle && (
                <Copy
                  testID={`${testID}-subtitle`}
                  size="metadata"
                  muted
                  numberOfLines={1}
                  ellipsizeMode="tail"
                  accessibilityLabel={subtitle}
                  style={{ maxWidth: '100%' }}
                >
                  {subtitle}
                </Copy>
              )}
              {centerElement}
            </>
          )}
        </View>
        {rightElement ? (
          <AppBarActionProvider value={true}>
            <View
              testID={`${testID}-trailing`}
              onLayout={sideSlots ? undefined : (event) => setTrailingWidth(event.nativeEvent.layout.width)}
              style={{ ...(sideSlots ? sideSlot : { flexShrink: 0 }), alignItems: 'flex-end' }}
            >
              {rightElement}
            </View>
          </AppBarActionProvider>
        ) : (
          sideSlots && <View style={sideSlot} />
        )}
      </View>
      {bottomElement}
    </View>
  );
}
