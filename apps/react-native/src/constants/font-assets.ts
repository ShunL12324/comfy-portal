import { Platform } from 'react-native';

/** Loaded once at startup. Every design-system face must have a real asset. */
export const fontAssets = {
  InterRegular: require('../../assets/fonts/Inter24pt-Regular.ttf'),
  InterMedium: require('../../assets/fonts/Inter24pt-Medium.ttf'),
  InterSemiBold: require('../../assets/fonts/Inter24pt-SemiBold.ttf'),
  InterBold: require('../../assets/fonts/Inter24pt-Bold.ttf'),
  IBMPlexSansItalic: require('../../assets/fonts/IBMPlexSans-Italic.ttf'),
  IBMPlexSansMediumItalic: require('../../assets/fonts/IBMPlexSans-MediumItalic.ttf'),
  IBMPlexSansSemiBoldItalic: require('../../assets/fonts/IBMPlexSans-SemiBoldItalic.ttf'),
  IBMPlexSansBoldItalic: require('../../assets/fonts/IBMPlexSans-BoldItalic.ttf'),
  IBMPlexMono: require('../../assets/fonts/IBMPlexMono-Regular.ttf'),
  IBMPlexMonoMedium: require('../../assets/fonts/IBMPlexMono-Medium.ttf'),
  IBMPlexMonoSemiBold: require('../../assets/fonts/IBMPlexMono-SemiBold.ttf'),
};

/** Each face's PostScript name, which is what iOS registers it under. */
const postScriptNames: Record<keyof typeof fontAssets, string> = {
  InterRegular: 'Inter24pt-Regular',
  InterMedium: 'Inter24pt-Medium',
  InterSemiBold: 'Inter24pt-SemiBold',
  InterBold: 'Inter24pt-Bold',
  IBMPlexSansItalic: 'IBMPlexSans-Italic',
  IBMPlexSansMediumItalic: 'IBMPlexSans-MedmItalic',
  IBMPlexSansSemiBoldItalic: 'IBMPlexSans-SmBldItalic',
  IBMPlexSansBoldItalic: 'IBMPlexSans-BoldItalic',
  IBMPlexMono: 'IBMPlexMono-Regular',
  IBMPlexMonoMedium: 'IBMPlexMono-Medium',
  IBMPlexMonoSemiBold: 'IBMPlexMono-SemiBold',
};

/**
 * A design-system face (a `designTokens.font` value) as a native view that
 * looks fonts up itself needs it: on iOS that is the PostScript name, since
 * the alias exists only in React Native's font manager. Without it a native
 * Markdown view quietly falls back to the system face.
 */
export function nativeFontName(face: string): string {
  return Platform.OS === 'ios' ? (postScriptNames[face as keyof typeof fontAssets] ?? face) : face;
}
