import { GlassSurface, floatingSurfaces } from '@/components/ui/design-system/glass-surface';
import { useDesign } from '@/components/ui/design-system/primitives';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { designTokens as t, type DesignColors } from '@/constants/design-tokens';
import { AlertCircle, CircleCheck, Info } from '@/constants/icons';
import { useMotionReduced } from '@/components/ui/design-system/use-motion-reduced';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Pressable, StyleSheet, TextStyle, useWindowDimensions, View, ViewStyle } from 'react-native';
import Animated, {
  Easing,
  interpolate,
  useAnimatedStyle,
  ReduceMotion,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import Toast from 'react-native-toast-message';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { appBarHeight } from '@/components/ui/design-system/touch';
import { sheetStackDepth } from '@/components/ui/design-system/sheet-stack';
import { toastEdge, toastOffset, toastQueue, toastText, type ToastMessage, type ToastType } from './toast-queue';
import { withOpacity } from './color';

/**
 * Props for custom toast components
 */
interface CustomToastProps {
  text1?: string;
  text2?: string;
  props?: Record<string, unknown>;
}

/**
 * Theme-specific style properties
 */
interface ThemedStyles {
  frame: ViewStyle;
  container: ViewStyle;
  successContainer: ViewStyle;
  errorContainer: ViewStyle;
  infoContainer: ViewStyle;
  row: ViewStyle;
  icon: ViewStyle;
  content: ViewStyle;
  title: TextStyle;
  message: TextStyle;
  successText: TextStyle;
  successAccent: TextStyle;
  errorText: TextStyle;
  errorAccent: TextStyle;
  infoText: TextStyle;
  infoAccent: TextStyle;
}

/**
 * Generates theme-specific styles for toast components
 */
const getThemedStyles = (c: DesignColors): ThemedStyles =>
  StyleSheet.create({
    // A definite width rather than shrink-to-fit: text measured at the
    // content's own width can wrap one line more once drawn, which spilled the
    // last line below the box.
    frame: {
      width: '100%',
      maxWidth: t.toast.maxWidth,
      alignSelf: 'center',
    },
    container: {
      marginHorizontal: t.layout.inset,
      borderRadius: t.radius.panel,
      paddingVertical: t.layout.rowY,
      paddingHorizontal: t.layout.rowX,
    },
    successContainer: {
      backgroundColor: c.card,
      borderWidth: 1,
      borderColor: c.line,
    },
    errorContainer: {
      backgroundColor: c.card,
      borderWidth: 1,
      borderColor: c.line,
    },
    infoContainer: {
      backgroundColor: c.card,
      borderWidth: 1,
      borderColor: c.line,
    },
    row: {
      flexDirection: 'row',
      alignItems: 'flex-start',
    },
    icon: {
      // Centres the control-size icon on the title's first line.
      marginTop: (t.leading.body - t.icon.control) / 2,
      marginRight: t.layout.related,
    },
    content: {
      flex: 1,
    },
    title: {
      fontFamily: t.font.semibold,
      fontSize: t.type.body,
      lineHeight: t.leading.body,
      fontWeight: '400',
      letterSpacing: 0.1,
      marginBottom: t.layout.label,
    },
    message: {
      fontFamily: t.font.sans,
      fontSize: t.type.label,
      lineHeight: t.leading.label,
      color: c.secondary,
      letterSpacing: 0.1,
    },
    successText: {
      color: c.ink,
    },
    successAccent: {
      color: c.ready,
    },
    errorText: {
      color: c.ink,
    },
    errorAccent: {
      color: c.danger,
    },
    infoText: {
      color: c.ink,
    },
    infoAccent: {
      color: c.secondary,
    },
  });

/**
 * Toast bodies. Declared as named components rather than inline in the config
 * object: they call useDesign, and a lowercase key made the hooks lint
 * read them as plain functions calling a hook illegally.
 */
const SuccessToast = ({ text1, text2 }: CustomToastProps) => {
  const c = useDesign();
  const styles = getThemedStyles(c);

  return (
    <View style={styles.frame}>
      <View style={[styles.container, styles.successContainer]}>
        <View style={styles.row}>
          <Icon as={CircleCheck} size="sm" style={[styles.icon, styles.successAccent]} />
          <View style={styles.content}>
            <Text numberOfLines={t.toast.titleLines} style={[styles.title, styles.successText]}>
              {text1}
            </Text>
            {text2 && (
              <Text numberOfLines={t.toast.messageLines} style={styles.message}>
                {text2}
              </Text>
            )}
          </View>
        </View>
      </View>
    </View>
  );
};

const ErrorToast = ({ text1, text2 }: CustomToastProps) => {
  const c = useDesign();
  const styles = getThemedStyles(c);

  return (
    <View style={styles.frame}>
      <View style={[styles.container, styles.errorContainer]}>
        <View style={styles.row}>
          <Icon as={AlertCircle} size="sm" style={[styles.icon, styles.errorAccent]} />
          <View style={styles.content}>
            <Text numberOfLines={t.toast.titleLines} style={[styles.title, styles.errorText]}>
              {text1}
            </Text>
            {text2 && (
              <Text numberOfLines={t.toast.messageLines} style={styles.message}>
                {text2}
              </Text>
            )}
          </View>
        </View>
      </View>
    </View>
  );
};

const InfoToast = ({ text1, text2 }: CustomToastProps) => {
  const c = useDesign();
  const styles = getThemedStyles(c);

  return (
    <View style={styles.frame}>
      <View style={[styles.container, styles.infoContainer]}>
        <View style={styles.row}>
          <Icon as={Info} size="sm" style={[styles.icon, styles.infoAccent]} />
          <View style={styles.content}>
            <Text numberOfLines={t.toast.titleLines} style={[styles.title, styles.infoText]}>
              {text1}
            </Text>
            {text2 && (
              <Text numberOfLines={t.toast.messageLines} style={styles.message}>
                {text2}
              </Text>
            )}
          </View>
        </View>
      </View>
    </View>
  );
};

const toastConfig = {
  success: SuccessToast,
  error: ErrorToast,
  info: InfoToast,
};

const VISIBLE_MS = 3000;

/** Shows a toast clear of navigation: under the app bar, or at the bottom while a sheet is open. */
function show(type: ToastType, title: string, message?: string): void {
  const edge = toastEdge(sheetStackDepth());
  if (floatingSurfaces) toastQueue.show(type, title, message, edge);
  else
    Toast.show({
      type,
      text1: toastText(title),
      text2: toastText(message) || undefined,
      position: edge,
      visibilityTime: VISIBLE_MS,
    });
}

/**
 * Utility object for showing different types of toasts. Titles are up to four words in sentence case
 * ("Generation lost"), with one sentence under them.
 */
export const showToast = {
  success: (title: string, message?: string): void => show('success', title, message),
  error: (title: string, message?: string): void => show('error', title, message),
  info: (title: string, message?: string): void => show('info', title, message),
};

export { toastConfig };

/** Every native modal host shares the same safe-area positioning contract. */
export function AppToast({ root = false }: { root?: boolean }) {
  const insets = useSafeAreaInsets();
  const bar = appBarHeight(useWindowDimensions());
  const top = toastOffset('top', insets, bar, t.layout.related);
  const bottom = toastOffset('bottom', insets, bar, t.layout.inset);
  if (floatingSurfaces) return <GlassToastHost root={root} topOffset={top} bottomOffset={bottom} />;
  return <Toast config={toastConfig} topOffset={top} bottomOffset={bottom} />;
}

const ENTER_EASING = Easing.bezier(...t.easing.enter);
const EXIT_EASING = Easing.bezier(...t.easing.exit);
const TOAST_ICONS = { success: CircleCheck, error: AlertCircle, info: Info } as const;

/**
 * The toast is glass (or its blur), like the system's banners. The library's
 * container fades opacity as it slides, and glass under an opacity animation
 * stops rendering (expo#51575, #50097), as does a blur, so this host only slides; the glass
 * itself comes and goes through its effect style. A tap dismisses it. Android keeps the library's toast.
 */
function GlassToastHost({ root, topOffset, bottomOffset }: { root: boolean; topOffset: number; bottomOffset: number }) {
  const c = useDesign();
  const styles = useMemo(() => getThemedStyles(c), [c]);
  const reduced = useMotionReduced();
  const [hostId] = useState(toastQueue.hostId);
  useLayoutEffect(() => toastQueue.addHost(hostId, root), [hostId, root]);
  const { toast } = useSyncExternalStore(toastQueue.subscribe, toastQueue.getState, toastQueue.getState);
  const active = toastQueue.isActiveHost(hostId);
  const visible = active && toast !== null;
  // The last toast stays drawn while it slides away.
  const [shown, setShown] = useState<ToastMessage | null>(null);
  if (visible && toast !== shown) setShown(toast);
  if (!active && shown) setShown(null);
  const [height, setHeight] = useState(0);
  const progress = useSharedValue(0);
  const previousVisible = useRef(false);

  useLayoutEffect(() => {
    if (visible) toastQueue.presented(toast.id, hostId);
  }, [visible, toast, hostId]);

  useEffect(() => {
    if (!visible) return;
    const timer = setTimeout(() => toastQueue.hide(toast.id), VISIBLE_MS);
    return () => clearTimeout(timer);
  }, [visible, toast]);

  useEffect(() => {
    const target = visible ? 1 : 0;
    progress.set(
      reduced || !active || previousVisible.current === visible
        ? target
        : withTiming(target, {
            duration: visible ? t.motion.enter : t.motion.exit,
            easing: visible ? ENTER_EASING : EXIT_EASING,
            reduceMotion: ReduceMotion.Never,
          }),
    );
    previousVisible.current = visible;
  }, [visible, active, reduced, progress]);

  const { height: windowHeight } = useWindowDimensions();
  const bottomEdge = shown?.edge === 'bottom';
  // Past its edge of the screen until it has been measured, so the first frame never shows in place.
  const travel = height > 0 ? height + (bottomEdge ? bottomOffset : topOffset) : windowHeight;
  const slide = useAnimatedStyle(() => ({
    transform: [
      {
        translateY: bottomEdge
          ? interpolate(progress.value, [0, 1], [travel, -bottomOffset])
          : interpolate(progress.value, [0, 1], [-travel, topOffset]),
      },
    ],
  }));

  if (!shown) return null;
  const type: ToastType = shown.type;
  return (
    <Animated.View
      pointerEvents={visible ? 'box-none' : 'none'}
      accessibilityElementsHidden={!visible}
      importantForAccessibility={visible ? 'auto' : 'no-hide-descendants'}
      aria-hidden={!visible}
      style={[
        { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
        bottomEdge ? { bottom: 0 } : { top: 0 },
        slide,
      ]}
    >
      <Pressable
        accessible={visible}
        accessibilityRole={visible ? 'alert' : undefined}
        accessibilityLabel={shown.message ? `${shown.title}. ${shown.message}` : shown.title}
        accessibilityHint="Dismisses the message"
        onPress={() => toastQueue.hide(shown.id)}
        style={styles.frame}
        onLayout={(event) => setHeight(event.nativeEvent.layout.height)}
      >
        <GlassSurface
          interactive
          visible={visible}
          tintColor={withOpacity(c.overlay, t.opacity.toastTint)}
          style={styles.container}
        >
          <View style={styles.row}>
            <Icon
              as={TOAST_ICONS[type]}
              size="sm"
              style={[
                styles.icon,
                type === 'error' ? styles.errorAccent : type === 'info' ? styles.infoAccent : styles.successAccent,
              ]}
            />
            <View style={styles.content}>
              <Text numberOfLines={t.toast.titleLines} style={[styles.title, styles.successText]}>
                {shown.title}
              </Text>
              {shown.message && (
                <Text numberOfLines={t.toast.messageLines} style={styles.message}>
                  {shown.message}
                </Text>
              )}
            </View>
          </View>
        </GlassSurface>
      </Pressable>
    </Animated.View>
  );
}
