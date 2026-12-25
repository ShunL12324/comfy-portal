import { useDeviceLayout, usePageGutter } from '@/hooks/use-device-layout';
import { useContentInsets } from '@/hooks/use-floating-insets';
import { designTokens as t } from '@/constants/design-tokens';

/** The editor and the saved work share a 4:5 aperture. Reserve room for two
 * controls and the action rail on short screens, let larger type scroll. */
export function printWidth(width: number, height: number, insets: number) {
  if (width >= 530 && height <= 530) return Math.max(110, height * 0.8 - 72);
  if (width <= 529 && height < 864) return Math.max(144, (height - insets - (height <= 710 ? 298 : 341)) * 0.8);
  return Math.max(225, height * 0.415);
}

export function useRunLayout() {
  const { height, width } = useDeviceLayout();
  const { top, bottom } = useContentInsets();
  const gutter = usePageGutter();
  const short = height <= 710;
  const sideways = width >= 530 && height <= 530;
  const inset = Math.max(bottom, t.layout.inset);
  return {
    gutter,
    short,
    sideways,
    inset,
    maxWidth: printWidth(width, height, top + inset),
    marginTop: short ? t.layout.label : t.print.rowTiny,
  };
}
