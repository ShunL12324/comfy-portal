import { ModelSelector } from '@/components/common/selectors/model';
import { NumberInput } from '@/components/self-ui/number-input';
import { NativeSwitch } from '@/components/ui/design-system/native-controls';
import { Action, Copy, useDesign } from '@/components/ui/design-system/primitives';
import { designTokens as t } from '@/constants/design-tokens';
import { PressSurface } from '@/components/ui/design-system/press-surface';
import { Collapsible } from '@/components/ui/design-system/collapsible';
import { X } from '@/constants/icons';
import { LORA_STRENGTH, loraStrengthLabel } from '@/features/comfy-node/utils/lora-strength';
import { View, useWindowDimensions } from 'react-native';
import SubItem from './sub-item';

interface LoraRowProps {
  /** Row heading; also names the switch and remove button for screen readers. */
  title: string;
  serverId: string;
  lora: string;
  onLoraChange: (lora: string) => void;
  /**
   * Node class and input whose option list the picker shows. Power Lora
   * declares no LoRA input of its own, so it borrows `LoraLoader`'s.
   */
  classType: string;
  inputName?: string;
  /** `undefined` means linked to another node: shown, not editable. */
  strength: number | undefined;
  onStrengthChange: (strength: number) => void;
  /**
   * `shared` when one strength drives model and clip, `model` when it is the
   * model half of a split (or the only strength of a model-only loader).
   */
  strengthKind: 'shared' | 'model';
  /** Present only when the row carries a separate clip strength. */
  clipStrength?: number;
  onClipStrengthChange?: (strength: number) => void;
  /** Present only for loaders that can switch a row off (Power Lora). */
  enabled?: boolean;
  onEnabledChange?: (enabled: boolean) => void;
  onRemove?: () => void;
}

function StrengthField({
  label,
  controlLabel,
  value,
  onChange,
}: {
  label: string;
  controlLabel?: string;
  value: number | undefined;
  onChange: (value: number) => void;
}) {
  return (
    <SubItem title={label} inline>
      {value === undefined ? (
        <Copy size="metadata" muted>
          Linked to another node.
        </Copy>
      ) : (
        <NumberInput
          label={controlLabel ?? label}
          layout="inline"
          value={value}
          onChange={onChange}
          minValue={LORA_STRENGTH.min}
          maxValue={LORA_STRENGTH.max}
          step={LORA_STRENGTH.step}
          decimalPlaces={LORA_STRENGTH.decimalPlaces}
        />
      )}
    </SubItem>
  );
}

/**
 * One LoRA: picker, strength (plus clip strength where the node splits it),
 * and, where the node has them, an on/off switch and a remove button. Core
 * `LoraLoader` / `LoraLoaderModelOnly` and each Power Lora row render through
 * this, so they share labels, the stepper, its step and its formatting.
 */
export default function LoraRow({
  title,
  serverId,
  lora,
  onLoraChange,
  classType,
  inputName = 'lora_name',
  strength,
  onStrengthChange,
  strengthKind,
  clipStrength,
  onClipStrengthChange,
  enabled,
  onEnabledChange,
  onRemove,
}: LoraRowProps) {
  const { width, height } = useWindowDimensions();

  const color = useDesign();
  const picker = { value: lora, onChange: onLoraChange, type: 'loras', classType, inputName, serverId };
  if (onEnabledChange || onRemove) {
    const label =
      lora
        .replace(/\\/g, '/')
        .split('/')
        .at(-1)
        ?.replace(/\.safetensors$/i, '') || title;
    const named = label === title ? label : title + ', ' + label;
    return (
      <View>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            columnGap: t.layout.related,
            marginRight: -t.layout.rowY,
          }}
        >
          <View style={{ flex: 1, minWidth: 0 }}>
            <ModelSelector
              {...picker}
              trigger={(onPress, missing) => (
                <PressSurface
                  feedback="row"
                  accessibilityRole="button"
                  accessibilityLabel={'Change ' + named}
                  accessibilityHint={missing ? 'Current value is not in the server list.' : undefined}
                  testID="model-selector"
                  onPress={onPress}
                  style={{ justifyContent: 'center', minHeight: t.height.touch }}
                >
                  <Copy style={{ fontFamily: t.font.medium, color: missing ? color.danger : color.ink }}>{label}</Copy>
                </PressSurface>
              )}
            />
          </View>
          {!!onEnabledChange && (
            <NativeSwitch label={'Enable ' + named} value={enabled === true} onValueChange={onEnabledChange} />
          )}
          {onRemove && <Action kind="text" icon={X} label={'Remove ' + named} onPress={onRemove} />}
        </View>
        <Collapsible open={enabled !== false}>
          <View style={{ paddingVertical: t.layout.related, gap: t.layout.related }}>
            <StrengthField
              label={strengthKind === 'model' ? 'Model' : 'Strength'}
              controlLabel={'Model strength, ' + named}
              value={strength}
              onChange={onStrengthChange}
            />
            {onClipStrengthChange && (
              <StrengthField
                label="CLIP"
                controlLabel={'CLIP strength, ' + named}
                value={clipStrength}
                onChange={onClipStrengthChange}
              />
            )}
          </View>
        </Collapsible>
      </View>
    );
  }
  const room = width >= t.navigation.compactWidth && height >= t.node.roomyHeight;
  return (
    <SubItem title={title} choice>
      <View style={{ gap: room ? t.layout.inset : t.node.fieldGap, paddingVertical: room ? t.layout.field : 0 }}>
        <ModelSelector {...picker} fieldTitle={title} />
        <StrengthField label={loraStrengthLabel(strengthKind)} value={strength} onChange={onStrengthChange} />
        {onClipStrengthChange && (
          <StrengthField label="CLIP strength" value={clipStrength} onChange={onClipStrengthChange} />
        )}
      </View>
    </SubItem>
  );
}
