import type { ReactNode } from 'react';
import type { StyleProp, ViewStyle } from 'react-native';
import type { ButtonProps } from '@expo/ui/swift-ui';
import type { DesignMode } from '@/constants/design-tokens';

export type SFSymbol = NonNullable<ButtonProps['systemImage']>;

/** One row of a native menu. */
export interface NativeMenuItem {
  key: string;
  label: string;
  /** The row's glyph: an SF Symbol, since the system draws the menu. */
  systemImage: SFSymbol;
  /** A second line under the label, e.g. a count. */
  subtitle?: string;
  destructive?: boolean;
  disabled?: boolean;
  onPress: () => void;
}

export interface NativeMenuProps {
  /** The trigger's accessible name. */
  label: string;
  /** Groups of rows, divided by a separator. */
  sections: NativeMenuItem[][];
  /** A line above the rows that names the object (sheets.md §2.9's caption). */
  caption?: string;
  /** A tap runs this and a hold opens the menu (Send). Without it a tap opens the menu. */
  onPrimaryAction?: () => void;
  /** The trigger as the app draws it; the menu is laid over it and opens from it. None: the menu fills `style`. */
  children?: ReactNode;
  /** Pins the menu's scheme, e.g. dark over media; otherwise it follows the app's theme. */
  colorScheme?: DesignMode;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}
