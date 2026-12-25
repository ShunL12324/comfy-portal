import { designTokens as t, iconStroke } from '@/constants/design-tokens';
import { X } from '@/constants/icons';
import { BarIcon } from './bar-actions';
import { PressSurface } from './press-surface';
import { useDesign } from './primitives';
import { Platform, View } from 'react-native';

const android = Platform.OS === 'android';
const glyphSize = android ? t.icon.large : t.icon.medium;

export const closeButtonOutset = (t.height.touch - t.sheet.closeDisk) / 2;

/** Sheets have a quiet inset circle. Media chrome supplies its own surface. */
export function CloseButton({
  onPress,
  disabled = false,
  bare = false,
  label = 'Close',
  testID,
}: {
  onPress: () => void;
  disabled?: boolean;
  /**
   * Inside a glass or blur circle its host draws: the media viewer's, whose chrome fades its glyphs and never its
   * glass. The same circle and ✕, with the surface from the host.
   */
  bare?: boolean;
  label?: string;
  testID?: string;
}) {
  const c = useDesign();
  if (bare)
    return (
      <BarIcon icon={X} label={label} onPress={onPress} disabled={disabled} iconSize={t.icon.medium} testID={testID} />
    );
  return (
    <PressSurface
      feedback="wash"
      radius={t.height.touch / 2}
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={{
        width: t.height.touch,
        height: t.height.touch,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: disabled ? t.opacity.disabled : 1,
      }}
    >
      <View
        style={{
          width: t.sheet.closeDisk,
          height: t.sheet.closeDisk,
          borderRadius: t.sheet.closeDisk / 2,
          backgroundColor: c.well,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <X size={glyphSize} strokeWidth={iconStroke(glyphSize)} color={c.muted} />
      </View>
    </PressSurface>
  );
}
