import { Switch as GluestackSwitch } from '@/components/ui/switch';
import { View as Box } from '@/components/ui/view';
import { designTokens as t } from '@/constants/design-tokens';
import { Segments, useDesign } from './primitives';
import { switchSlop } from './touch';
import type { Insets } from 'react-native';

/**
 * The single entry point for the app's toggle controls.
 *
 * Node parameters used to reach for three separate hand-drawn implementations
 * (a Reanimated switch, a RadioGroup segmented track, and a third icon track in
 * the Run sheet), so the same boolean read differently depending on which node
 * you opened. Everything now routes through this module: switches keep their native
 * integration, and segmented tracks use the reviewed design-system rendering.
 */

type SwitchSize = 'sm' | 'md' | 'lg';

// The native switch measures 51x31 before the size scale, which leaves the small variant well under the
// 44-point floor. Slop is expressed in the control's own coordinate space, so `switchSlop` divides by the scale
// it will be rendered at; adding padding instead would move the row's layout.
const SWITCH_HIT_SLOP: Record<SwitchSize, Insets> = {
  sm: switchSlop('sm'),
  md: switchSlop('md'),
  lg: switchSlop('lg'),
};

export function NativeSwitch({
  value,
  onValueChange,
  label,
  disabled = false,
  size = 'sm',
}: {
  value: boolean;
  onValueChange: (value: boolean) => void;
  label: string;
  disabled?: boolean;
  size?: SwitchSize;
}) {
  const c = useDesign();
  const slop = SWITCH_HIT_SLOP[size];

  return (
    <Box style={{ minHeight: t.height.touch, justifyContent: 'center' }}>
      <GluestackSwitch
        size={size}
        value={value}
        onValueChange={onValueChange}
        isDisabled={disabled}
        accessibilityRole="switch"
        accessibilityLabel={label}
        accessibilityState={{ checked: value, disabled }}
        aria-label={label}
        // Paint the platform widget with the design system's own roles so the
        // native control still belongs to the sheet it sits in.
        trackColor={{ false: c.boundary, true: c.tint }}
        thumbColor={value ? c.onTint : undefined}
        ios_backgroundColor={c.boundary}
        hitSlop={slop}
      />
    </Box>
  );
}

/**
 * Labelled enum choices share the reviewed Gluestack composition on all
 * platforms. UIKit's capsule track and thumb cannot both follow our small
 * corner tokens, so the node control uses Segments while switches stay native.
 */
export function NativeSegments({
  options,
  value,
  onChange,
  label = 'Selection',
  disabled = false,
  strong = false,
}: {
  options: string[];
  value: string;
  onChange: (value: string) => void;
  label?: string;
  disabled?: boolean;
  strong?: boolean;
}) {
  return (
    <Segments strong={strong} options={options} value={value} onChange={onChange} label={label} disabled={disabled} />
  );
}
