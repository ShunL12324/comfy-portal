import { haptics } from '@/utils/haptics';
import { PressSurface } from '@/components/ui/design-system/press-surface';
import { Copy, useDesign } from '@/components/ui/design-system/primitives';
import { View as Box } from '@/components/ui/view';
import { Check } from '@/constants/icons';
import { designTokens as t, iconStroke, type DesignColors } from '@/constants/design-tokens';
import { SelectorOption } from '../types';

interface ItemProps {
  item: SelectorOption;
  isSelected: boolean;
  onSelect: (value: string) => void;
}

/**
 * One selection treatment for text rows, model rows and image/model tiles. Media tiles are `card`s with no
 * outline, on the sheet's `paper`; the edge is the selection's: tintSurface, the ink
 * edge and a Check.
 */
export function getOptionSurfaceStyle(c: DesignColors, isSelected: boolean, media = false) {
  return {
    backgroundColor: isSelected ? c.tintSurface : media ? c.card : 'transparent',
    borderRadius: media ? t.radius.panel : t.radius.control,
    borderWidth: 1,
    borderColor: isSelected ? c.tint : 'transparent',
  };
}

export function Item({ item, isSelected, onSelect }: ItemProps) {
  const c = useDesign();
  return (
    <PressSurface
      feedback="wash"
      radius={t.radius.control}
      accessibilityRole="button"
      accessibilityLabel={item.displayLabel ?? item.label}
      accessibilityState={{ selected: isSelected }}
      aria-pressed={isSelected}
      testID={`selector-option-${item.value}`}
      onPress={() => {
        if (!isSelected) haptics.selection();
        onSelect(item.value);
      }}
      style={{ minHeight: t.sheet.option, justifyContent: 'center' }}
    >
      <Box
        style={{
          minHeight: t.height.touch,
          paddingVertical: t.layout.rowY,
          gap: t.layout.related,
          flexDirection: 'row',
          alignItems: 'center',
        }}
      >
        {item.icon}
        <Box style={{ flex: 1, gap: t.layout.label }}>
          <Copy size="body" style={{ color: c.ink, fontWeight: '500' }} numberOfLines={2} ellipsizeMode="tail">
            {item.displayLabel ?? item.label}
          </Copy>
          {item.description && (
            <Copy size="label" muted numberOfLines={2}>
              {item.description}
            </Copy>
          )}
        </Box>
        <Box style={{ width: t.icon.control, height: t.icon.control }}>
          {isSelected && (
            <Check
              width={t.icon.control}
              height={t.icon.control}
              strokeWidth={iconStroke(t.icon.control)}
              color={c.ink}
            />
          )}
        </Box>
      </Box>
    </PressSurface>
  );
}
