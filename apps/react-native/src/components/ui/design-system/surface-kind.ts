import type { DesignMode } from '@/constants/design-tokens';

/**
 * What a floating control (a bar's round button, the composer, a toast) is drawn with:
 * - `glass`: iOS 26's Liquid Glass;
 * - `blur`: the frosted fallback, the system's material on older iOS and a CSS backdrop on web;
 * - `flat`: no floating surface, the plain bars (Android: its blur needs every screen's content inside a
 *   `BlurTargetView`, and can't reach toasts or sheets above it).
 *
 * Every layout choice that follows glass (round buttons, the floating live bar, short fades) asks
 * `kind !== 'flat'`, so glass and blur look alike and only the material differs.
 */
export type FloatingSurfaceKind = 'glass' | 'blur' | 'flat';

export function floatingSurfaceKind(os: string, liquidGlass: boolean): FloatingSurfaceKind {
  if (os === 'ios') return liquidGlass ? 'glass' : 'blur';
  if (os === 'web') return 'blur';
  return 'flat';
}

/**
 * Both native and frosted glass become an opaque surface of the same shape under Reduce Transparency.
 */
export type SurfaceFinish = FloatingSurfaceKind | 'solid';

export function surfaceFinish(kind: FloatingSurfaceKind, reduceTransparency: boolean): SurfaceFinish {
  return kind !== 'flat' && reduceTransparency ? 'solid' : kind;
}

/** UIKit's bar material, the one navigation bars and toolbars use, in the surface's scheme. */
export function blurMaterial(mode: DesignMode) {
  return mode === 'dark' ? 'systemChromeMaterialDark' : 'systemChromeMaterialLight';
}

/** The web backdrop, as the mock-ups drew it: blur, then a saturation lift so colour survives the tint. */
export const webBackdrop = 'blur(16px) saturate(170%)';
