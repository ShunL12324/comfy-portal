import { glassAvailable, useGlassScheme } from '@/components/ui/design-system/glass-surface';
import { Button, Divider, Host, Label, Menu, RNHostView, Section, Text } from '@expo/ui/swift-ui';
import { accessibilityIdentifier, accessibilityLabel, disabled, menuIndicator } from '@expo/ui/swift-ui/modifiers';
import { Fragment } from 'react';
import { StyleSheet, View } from 'react-native';
import type { NativeMenuItem, NativeMenuProps } from './native-menu.types';

export type { NativeMenuItem, NativeMenuProps, SFSymbol } from './native-menu.types';

/**
 * iOS 26 draws its menus as glass that grows out of the control, with the
 * system's haptics, roles and VoiceOver. Earlier iOS keeps the app's menus.
 */
export const nativeMenusAvailable = glassAvailable;

/**
 * A system menu (SwiftUI `Menu`, through @expo/ui) opened from a trigger the
 * app draws. The trigger keeps its look; the menu's own label is an empty
 * view laid over it, so a tap anywhere on the trigger opens the menu from
 * there. Rows use SF Symbols and the system font: the menu is the system's.
 * Only for `nativeMenusAvailable`; elsewhere callers keep their own menu.
 */
export function NativeMenu({
  label,
  sections,
  caption,
  onPrimaryAction,
  colorScheme,
  children,
  style,
  testID,
}: NativeMenuProps) {
  const inherited = useGlassScheme();
  const scheme = colorScheme ?? inherited;
  return (
    <View style={style}>
      {/* The menu speaks for the trigger. */}
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {children}
      </View>
      <Host style={StyleSheet.absoluteFill} colorScheme={scheme} ignoreSafeArea="all">
        <Menu
          label={
            <RNHostView>
              <View style={{ flex: 1 }} />
            </RNHostView>
          }
          onPrimaryAction={onPrimaryAction}
          // The id goes on the system's button: the view around it isn't an element UI tests can tap.
          modifiers={[
            menuIndicator('hidden'),
            accessibilityLabel(label),
            ...(testID ? [accessibilityIdentifier(testID)] : []),
          ]}
        >
          {sections.map((items, index) => {
            const rows = items.map((item) => <MenuRow key={item.key} item={item} />);
            return (
              <Fragment key={items[0]?.key ?? index}>
                {index > 0 && <Divider />}
                {/* The caption heads the first group, as the system titles a menu's section. */}
                {index === 0 && caption ? <Section title={caption}>{rows}</Section> : rows}
              </Fragment>
            );
          })}
        </Menu>
      </Host>
    </View>
  );
}

function MenuRow({ item }: { item: NativeMenuItem }) {
  const modifiers = item.disabled ? [disabled(true)] : undefined;
  const role = item.destructive ? 'destructive' : undefined;
  if (!item.subtitle)
    return (
      <Button
        label={item.label}
        systemImage={item.systemImage}
        role={role}
        modifiers={modifiers}
        onPress={item.onPress}
      />
    );
  // A label of two texts: the system menu shows the second as the row's subtitle.
  return (
    <Button role={role} modifiers={modifiers} onPress={item.onPress}>
      <Label systemImage={item.systemImage}>
        <Text>{item.label}</Text>
        <Text>{item.subtitle}</Text>
      </Label>
    </Button>
  );
}
