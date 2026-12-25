import { CompactChoice } from '../compact-choice';
import { useCompactControls } from '@/components/ui/design-system/control-density';
import { Action, Copy, Row, StateIcon, useDesign } from '@/components/ui/design-system/primitives';
import { HStack } from '@/components/ui/hstack';
import { Icon } from '@/components/ui/icon';
import { haptics } from '@/utils/haptics';
import { PressSurface } from '@/components/ui/design-system/press-surface';
import { View as Box } from '@/components/ui/view';
import { VStack } from '@/components/ui/vstack';
import { useModelRefresh } from '@/components/common/selectors/model/use-model-refresh';
import { BottomSheetModal } from '@gorhom/bottom-sheet';
import { Image } from 'expo-image';
import { Check, ImageIcon } from '@/constants/icons';
import { DropdownChevron, fieldEdge } from '@/components/ui/design-system/field-chrome';
import React, { useCallback, useRef } from 'react';
import { SearchableBottomSheet } from '../bottom-sheet';
import { Sheet } from '@/components/ui/design-system/overlays';
import { useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SelectorOption } from '../types';
import { useModelOptions } from './use-model-options';
import { modelPickerTitle, modelSearchNoun } from './picker-title';
import { designTokens as t } from '@/constants/design-tokens';

interface ModelSelectorProps {
  /** Stacks expose the layer name alongside its own controls instead of a second title. */
  trigger?: (open: () => void, missing: boolean) => React.ReactElement;
  fieldTitle?: string | null;
  optional?: boolean;
  value: string;
  onChange: (value: string) => void;
  onRefresh?: () => Promise<void>;
  isRefreshing?: boolean;
  /**
   * Model folders behind this input. Drives preview images and the refresh
   * button; the option list itself comes from the server whenever it can.
   */
  type?: string | string[];
  /** Node class this picker belongs to, e.g. `CheckpointLoaderSimple`. */
  classType?: string;
  /** Input this picker edits, e.g. `ckpt_name`. */
  inputName?: string;
  serverId: string;
}

function ModelPreview({ image, label, large = false }: { image?: string; label: string; large?: boolean }) {
  const c = useDesign();
  const [failedImage, setFailedImage] = React.useState<string>();
  if (!image || failedImage === image) {
    return (
      <Box className="h-full w-full items-center justify-center" style={{ backgroundColor: large ? c.card : c.well }}>
        <StateIcon icon={ImageIcon} size={large ? t.icon.large : t.icon.control} />
        {large && (
          <>
            <Copy style={{ fontFamily: t.font.semibold, marginTop: t.layout.field }}>Preview unavailable</Copy>
            <Copy muted size="label">
              You can still choose this model.
            </Copy>
          </>
        )}
      </Box>
    );
  }

  return (
    <Image
      source={{ uri: image }}
      alt={label}
      style={{ height: '100%', width: '100%' }}
      contentFit={large ? 'contain' : 'cover'}
      onError={() => setFailedImage(image)}
    />
  );
}

export function ModelSelector({
  trigger,
  value,
  onChange,
  onRefresh: customOnRefresh,
  isRefreshing: customIsRefreshing,
  type = 'checkpoints',
  fieldTitle = modelPickerTitle(type),
  optional = false,
  classType,
  inputName,
  serverId,
}: ModelSelectorProps) {
  const [isVisible, setIsVisible] = React.useState(false);
  const [selectedPreview, setPreview] = React.useState<{ item: SelectorOption; owner: () => boolean } | null>(null);
  const c = useDesign();
  const compact = useCompactControls();
  const bottomSheetRef = useRef<BottomSheetModal>(null);
  const folders = Array.isArray(type) ? type : [type];
  const { refresh, current } = useModelRefresh(serverId, folders);
  const select = useCallback(
    (filename: string) => {
      if (current()) onChange(filename);
    },
    [current, onChange],
  );

  const onRefresh = customOnRefresh ?? refresh;
  const preview = selectedPreview?.owner === current ? selectedPreview.item : null;

  const handlePress = useCallback(() => {
    setIsVisible(true);
  }, []);

  const handleClose = useCallback(() => {
    setIsVisible(false);
    setPreview(null);
  }, []);

  const { options: allOptions, fromServer } = useModelOptions({ serverId, classType, inputName, folders });

  const options = React.useMemo(() => {
    if (!optional) return allOptions;
    const empty = (item: SelectorOption) => ['none', 'None', '无'].includes(item.value);
    return [
      { value: allOptions.find(empty)?.value ?? 'None', label: 'None' },
      ...allOptions.filter((item) => !empty(item)),
    ];
  }, [allOptions, optional]);

  // The server's node definition is exhaustive, so a value missing from it
  // genuinely isn't installed — flagged on the trigger rather than cleared,
  // since silently dropping it would erase what the workflow actually asked
  // for, and generate rejecting it is the honest outcome for a model that was
  // never there. From the local folder-cache fallback (fromServer: false)
  // absence only means we haven't rescanned since it appeared, so it isn't
  // flagged. 'None' is excluded: ComfyUI uses it as the literal enum for an
  // unset optional model, not a missing one.
  //
  // The picker itself only ever shows real, installed models — a value that
  // isn't there isn't something to pick, so it's never added as a tile.
  const isMissing =
    fromServer &&
    !!value &&
    (!optional || !['None', 'none', '无'].includes(value)) &&
    value !== 'None' &&
    !options.some((option) => option.value === value);
  const currentOption = options.find((option) => option.value === value);
  const missingLabel = isMissing ? value.replace(/\.[^/.]+$/, '') : undefined;

  const renderTrigger = useCallback(
    () =>
      trigger ? (
        trigger(handlePress, isMissing)
      ) : compact ? (
        <CompactChoice
          title={fieldTitle}
          model
          value={value?.replace(/\\/g, '/').split('/').pop() || 'Choose model'}
          warning={isMissing ? 'Current value is not in the server list.' : undefined}
          onPress={handlePress}
        />
      ) : (
        <Box className="rounded-lg bg-well overflow-hidden" style={fieldEdge(c, { invalid: isMissing })}>
          <PressSurface
            testID="model-selector"
            accessibilityRole="button"
            accessibilityLabel={`Model: ${value || 'Choose'}`}
            onPress={handlePress}
          >
            <HStack space="sm" className="p-3 items-center justify-between">
              <HStack space="sm" className="flex-1 items-center">
                {!!currentOption?.image && (
                  <Box className="h-8 w-8 rounded-md overflow-hidden">
                    <ModelPreview image={currentOption.image} label={currentOption.label} />
                  </Box>
                )}
                <VStack space="xs" className="flex-1">
                  <Copy
                    style={{ fontWeight: '500', color: isMissing ? c.danger : c.ink }}
                    numberOfLines={1}
                    ellipsizeMode="tail"
                  >
                    {missingLabel || currentOption?.label || value || 'Choose model'}
                  </Copy>
                  {
                    <Copy size="label" muted={!isMissing} style={isMissing ? { color: c.danger } : undefined}>
                      {isMissing
                        ? 'Not installed on server'
                        : currentOption?.description || currentOption?.serverName || 'Choose a model'}
                    </Copy>
                  }
                </VStack>
              </HStack>
              <DropdownChevron c={c} />
            </HStack>
          </PressSurface>
        </Box>
      ),
    [handlePress, value, isMissing, currentOption, missingLabel, c, compact, fieldTitle, trigger],
  );

  const renderItem = useCallback(
    (item: SelectorOption, isSelected: boolean) => {
      const clear = optional && item.label === 'None';
      const name = [item.label, item.description].filter(Boolean).join(', ');
      return (
        <Box testID={`selector-option-${item.value}`}>
          <Row style={{ gap: t.layout.inset }}>
            {!clear && (
              <PressSurface
                accessibilityRole="button"
                feedback="media"
                radius={t.radius.small}
                accessibilityLabel={`Preview ${name}`}
                onPress={() => {
                  if (current()) setPreview({ item, owner: current });
                }}
                style={{
                  width: t.sheet.previewWidth,
                  height: t.sheet.previewHeight,
                  borderRadius: t.radius.small,
                  overflow: 'hidden',
                }}
              >
                <ModelPreview image={item.image} label={item.label} />
              </PressSurface>
            )}
            <PressSurface
              accessibilityRole="button"
              outerStyle={{ flex: 1, minWidth: 0 }}
              feedback="row"
              accessibilityLabel={name}
              accessibilityState={{ selected: isSelected }}
              aria-pressed={isSelected}
              onPress={() => {
                if (!current()) return;
                if (!isSelected) haptics.selection();
                onChange(item.value);
                handleClose();
              }}
              style={{
                minHeight: clear ? t.sheet.option : t.sheet.previewHeight + t.layout.related * 2,
                paddingVertical: t.layout.related,
                justifyContent: 'center',
              }}
            >
              <Row style={{ gap: t.layout.related }}>
                <Box style={{ flex: 1, gap: t.layout.label }}>
                  <Copy numberOfLines={2} ellipsizeMode="middle" style={{ fontFamily: t.font.medium }}>
                    {item.label}
                  </Copy>
                  {!!item.description && (
                    <Copy muted size="metadata" numberOfLines={2}>
                      {item.description}
                    </Copy>
                  )}
                </Box>
                {isSelected && <Icon as={Check} size="sm" style={{ color: c.ink }} />}
              </Row>
            </PressSurface>
          </Row>
        </Box>
      );
    },
    [optional, current, onChange, handleClose, c.ink],
  );

  return (
    <>
      <SearchableBottomSheet
        ref={bottomSheetRef}
        isVisible={isVisible}
        onClose={handleClose}
        onSelect={select}
        title={modelPickerTitle(type)}
        options={options}
        showSearch
        value={value}
        searchNoun={modelSearchNoun(type)}
        showRefreshButton={!!onRefresh}
        onRefresh={onRefresh}
        refreshScope={refresh}
        isRefreshing={customIsRefreshing}
        renderTrigger={renderTrigger}
        renderItem={renderItem}
        emptyComponent={<Copy muted>No models installed for this input. Refresh after installing on your server.</Copy>}
      />
      {preview && (
        <ModelSheet
          item={preview}
          onDismiss={(accepted) => {
            setPreview(null);
            if (!accepted || !current() || !options.some((item) => item.value === preview.value)) return;
            onChange(preview.value);
            handleClose();
          }}
        />
      )}
    </>
  );
}

/** Keep the picker underneath, retaining its query and current scroll offset. */
function ModelSheet({ item, onDismiss }: { item: SelectorOption; onDismiss: (accept: boolean) => void }) {
  const { height } = useWindowDimensions();
  const { top, bottom } = useSafeAreaInsets();
  const [open, setOpen] = React.useState(true);
  const accepted = useRef(false);
  const extent = Math.min(height * t.sheet.tallFraction, height - top - t.sheet.clearance);
  return (
    <Sheet
      open={open}
      onDismiss={() => onDismiss(accepted.current)}
      onClose={() => setOpen(false)}
      title={item.label}
      titleEllipsize="middle"
      stackBehavior="push"
      snapPoints={[extent]}
    >
      <Box
        style={{
          height: Math.max(
            t.height.action,
            extent - bottom - t.node.promptChrome - (item.description ? t.height.touch : 0),
          ),
          overflow: 'hidden',
        }}
      >
        <ModelPreview image={item.image} label={item.label} large />
      </Box>
      {!!item.description && (
        <Copy style={{ textAlign: 'center' }} size="metadata" muted>
          {item.description}
        </Copy>
      )}
      <Action
        kind="primary"
        fill
        onPress={() => {
          accepted.current = true;
          setOpen(false);
        }}
      >
        Use model
      </Action>
    </Sheet>
  );
}
