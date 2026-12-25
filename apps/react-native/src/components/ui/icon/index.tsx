import { iconSizes, iconStroke } from '@/constants/design-tokens';
import React from 'react';
import { Platform } from 'react-native';
import { createIcon, PrimitiveIcon, type IPrimitiveIcon, Svg } from '@gluestack-ui/core/icon/creator';
import { iconStyle } from './styles';
import { cssInterop } from 'nativewind';
import { VariantProps } from '@gluestack-ui/utils/nativewind-utils';

const UIIcon = createIcon({
  Root: PrimitiveIcon,
}) as React.ForwardRefExoticComponent<
  React.ComponentPropsWithoutRef<typeof PrimitiveIcon> & { strokeWidth?: number } & React.RefAttributes<
      React.ComponentRef<typeof Svg>
    >
>;

// The web primitive forwards ordinary classes. Only the native host needs
// NativeWind to extract the foreground and dimensions from those classes.
if (Platform.OS !== 'web')
  cssInterop(UIIcon, {
    className: {
      target: 'style',
      nativeStyleToProp: {
        height: true,
        width: true,
        fill: true,
        color: 'classNameColor',
        stroke: true,
      },
    },
  });

type IconProps = IPrimitiveIcon & { strokeWidth?: number } & VariantProps<typeof iconStyle> &
  React.ComponentPropsWithoutRef<typeof UIIcon>;

const Icon = React.forwardRef<React.ComponentRef<typeof UIIcon>, IconProps>(function Icon(
  { size = 'md', className, ...props },
  ref,
) {
  const pixels = typeof size === 'number' ? size : iconSizes[size ?? 'md'];
  return (
    <UIIcon
      ref={ref}
      {...props}
      size={pixels}
      width={pixels}
      height={pixels}
      strokeWidth={props.strokeWidth ?? iconStroke(pixels)}
      className={iconStyle({ class: className })}
    />
  );
});

export { Icon };
