import { Copy, useDesign } from '@/components/ui/design-system/primitives';
import { MenuAction, MenuCaption, MenuSeparator } from '@/components/ui/design-system/popover-menu';
import { View } from 'react-native';
import { NativeMenu, nativeMenusAvailable, type NativeMenuItem } from '@/components/ui/design-system/native-menu';
import { PressSurface } from '@/components/ui/design-system/press-surface';
import { designTokens as t, iconStroke } from '@/constants/design-tokens';
import { ChevronDown, type PortalIcon } from '@/constants/icons';
import { Fragment, type ReactNode } from 'react';

/** A row of the title's menu: the system menu's SF Symbol, and the Portal glyph for the app's menu. */
export type TitleMenuItem = NativeMenuItem & { icon: PortalIcon };

/**
 * Constrain long titles to the bar's center column. Keep the trigger and its menu on the same surface.
 */
export function TitleMenu({
  title,
  label,
  leading,
  sections,
  caption,
  onPress,
  testID,
}: {
  title: string;
  /** The trigger's accessible name, e.g. "Office A6000, Ready. Server actions". */
  label: string;
  /** Before the title, e.g. the server's status dot. */
  leading?: ReactNode;
  sections: NativeMenuItem[][];
  /** The system menu's heading line (sheets.md §2.9). */
  caption?: string;
  onPress: () => void;
  testID?: string;
}) {
  const c = useDesign();
  // The title and its chevron are one control; the title truncates, the chevron never does.
  const trigger = (
    <PressSurface
      // On iOS 26 the system menu's button carries the id instead.
      testID={nativeMenusAvailable ? undefined : testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: t.layout.label,
        minWidth: 0,
        minHeight: t.height.touch,
        borderRadius: t.radius.control,
        paddingHorizontal: t.layout.related,
      }}
    >
      {leading}
      <Copy
        numberOfLines={1}
        style={{
          flexShrink: 1,
          fontFamily: t.font.titleSemibold,
          fontSize: t.type.heading,
          lineHeight: t.leading.heading,
        }}
      >
        {title}
      </Copy>
      <ChevronDown size={t.icon.small} strokeWidth={iconStroke(t.icon.small)} color={c.muted} />
    </PressSurface>
  );
  return (
    <View
      style={{
        alignSelf: 'center',
        maxWidth: '100%',
        minWidth: 0,
      }}
    >
      {nativeMenusAvailable ? (
        <NativeMenu label={label} sections={sections} caption={caption} testID={testID}>
          {trigger}
        </NativeMenu>
      ) : (
        trigger
      )}
    </View>
  );
}

/** The same rows in the app's `AnchoredMenu`, where the system menu isn't available. */
export function TitleMenuRows({
  sections,
  caption,
  onClose,
}: {
  sections: TitleMenuItem[][];
  caption?: string;
  onClose: () => void;
}) {
  return (
    <>
      {caption ? <MenuCaption>{caption}</MenuCaption> : null}
      {sections.map((section, index) => (
        <Fragment key={section[0]?.key ?? index}>
          {index > 0 && <MenuSeparator />}
          {section.map((item) => (
            <MenuAction
              key={item.key}
              icon={item.icon}
              label={item.label}
              danger={item.destructive}
              disabled={item.disabled}
              onPress={() => {
                onClose();
                item.onPress();
              }}
            />
          ))}
        </Fragment>
      ))}
    </>
  );
}
