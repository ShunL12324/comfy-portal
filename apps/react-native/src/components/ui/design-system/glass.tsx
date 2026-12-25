import { DesignColorProvider } from '@/components/ui/design-system/primitives';
import { GlassSchemeProvider } from '@/components/ui/design-system/glass-surface';
import { designColors, type DesignMode } from '@/constants/design-tokens';
import type { ReactNode } from 'react';

export {
  GlassGroup,
  GlassSurface,
  floatingSurfaces,
  glassAvailable,
  surfaceKind,
  useGlassScheme,
} from '@/components/ui/design-system/glass-surface';

/**
 * Pins one scheme for everything under it, glass and glyphs alike: the media
 * viewer's controls are always on black, whatever the app's theme.
 */
export function GlassScope({ mode, children }: { mode: DesignMode; children?: ReactNode }) {
  return (
    <GlassSchemeProvider value={mode}>
      <DesignColorProvider value={designColors[mode]}>{children}</DesignColorProvider>
    </GlassSchemeProvider>
  );
}
