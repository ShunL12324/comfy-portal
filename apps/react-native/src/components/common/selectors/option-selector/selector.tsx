import { CompactChoice } from '../compact-choice';
import { useCompactControls } from '@/components/ui/design-system/control-density';
import { designTokens as t } from '@/constants/design-tokens';
import { View } from 'react-native';
import { HStack } from '@/components/ui/hstack';
import { PressSurface } from '@/components/ui/design-system/press-surface';
import { Pencil } from '@/constants/icons';
import { Sheet } from '@/components/ui/design-system/overlays';
import { Input, InputField } from '@/components/ui/input';
import { Action, Copy, useDesign } from '@/components/ui/design-system/primitives';
import { DropdownChevron, fieldEdge } from '@/components/ui/design-system/field-chrome';
import { BottomSheetModal } from '@gorhom/bottom-sheet';
import React, { useCallback, useRef } from 'react';
import { SearchableBottomSheet } from '../bottom-sheet';
import { OptionSelectorProps } from './types';

export function OptionSelector<T extends string>({
  value,
  onChange,
  options,
  title = 'Option',
  panelTitle = title,
  initiallyOpen = false,
  inline = false,
  trigger,
  showSearch = false,
  allowCustom,
  searchNoun,
  missingLabel,
  emptyComponent,
  onRefresh,
  isRefreshing = false,
}: OptionSelectorProps<T>) {
  const compact = useCompactControls();
  const c = useDesign();
  const [isVisible, setIsVisible] = React.useState(initiallyOpen);
  const [custom, setCustom] = React.useState<string | null>(null);
  const accepted = useRef<string | null>(null);
  const bottomSheetRef = useRef<BottomSheetModal>(null);

  const handlePress = useCallback(() => {
    setIsVisible(true);
  }, []);

  const handleClose = useCallback(() => {
    setIsVisible(false);
    setCustom(null);
    accepted.current = null;
  }, []);

  const selectedOption = options.find((option) => option.value === value);
  const unavailable = !selectedOption && !!value && !!missingLabel;
  const label = selectedOption?.label || value || 'Choose';

  return (
    <>
      {trigger ? (
        trigger(handlePress)
      ) : compact || inline ? (
        <CompactChoice
          dropdown={inline}
          title={title}
          value={String(label)}
          warning={unavailable ? missingLabel : undefined}
          onPress={handlePress}
        />
      ) : (
        <PressSurface
          accessibilityRole="button"
          accessibilityLabel={[`${title}: ${label}`, unavailable && missingLabel].filter(Boolean).join('. ')}
          className="px-3 py-3 flex-row items-center justify-between"
          style={{
            ...fieldEdge(c, { invalid: unavailable }),
            backgroundColor: c.well,
            borderRadius: t.radius.control,
            minHeight: t.height.field,
            gap: t.layout.related,
          }}
          onPress={handlePress}
        >
          <HStack space="sm" className="flex-1 items-center">
            {selectedOption?.icon}
            <View style={{ flex: 1, gap: t.layout.label }}>
              <Copy numberOfLines={1}>{label}</Copy>
              {unavailable && (
                <Copy size="metadata" style={{ color: c.danger }}>
                  {missingLabel}
                </Copy>
              )}
            </View>
          </HStack>
          <DropdownChevron c={c} />
        </PressSurface>
      )}

      <SearchableBottomSheet
        ref={bottomSheetRef}
        isVisible={isVisible}
        onClose={handleClose}
        onSelect={(newValue) => {
          onChange(newValue as T);
          handleClose();
        }}
        title={panelTitle}
        options={options}
        value={value}
        showSearch={showSearch || compact}
        listFooter={
          allowCustom ? (
            <Action kind="text" icon={Pencil} onPress={() => setCustom('')}>
              Custom value
            </Action>
          ) : undefined
        }
        searchNoun={searchNoun}
        emptyComponent={emptyComponent}
        showRefreshButton={!!onRefresh}
        onRefresh={onRefresh}
        isRefreshing={isRefreshing}
      />
      {allowCustom && isVisible && (
        <Sheet
          open={custom !== null}
          stackBehavior="push"
          title="Custom value"
          dirty={!!custom}
          onClose={() => setCustom(null)}
          onDismiss={() => {
            const next = accepted.current;
            if (next) {
              handleClose();
              onChange(next as T);
            }
          }}
        >
          <Copy>Value</Copy>
          <Input>
            <InputField
              placeholder="Value"
              accessibilityLabel="Value"
              value={custom ?? ''}
              onChangeText={setCustom}
              autoFocus
            />
          </Input>
          <Action
            disabled={!custom?.trim()}
            onPress={() => {
              if (!custom?.trim()) return;
              accepted.current = custom.trim();
              setCustom(null);
            }}
          >
            Done
          </Action>
        </Sheet>
      )}
    </>
  );
}
