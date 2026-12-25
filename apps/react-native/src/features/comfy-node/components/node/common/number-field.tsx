import { useNodeForm } from './node-form';
import { Action, Copy } from '@/components/ui/design-system/primitives';
import { RotateCcw } from '@/constants/icons';
import { designTokens as t } from '@/constants/design-tokens';
import { NumberInput } from '@/components/self-ui/number-input';
import { NumberSlider } from '@/components/self-ui/slider';
import { NumberControl, numberFieldFor } from '@/features/comfy-node/utils/number-control';
import { defaultValueOf, isChangedFromDefault, type NumberSpec } from '@/features/comfy-node/utils/schema-inputs';
import { ReactNode } from 'react';
import SubItem from './sub-item';
import { View } from 'react-native';
import { useCompactControls } from '@/components/ui/design-system/control-density';

interface NumberFieldProps {
  title: string;
  inputKey: string;
  spec: NumberSpec;
  value: unknown;
  /** Overrides the slider/stepper choice; see `numberControlFor`. */
  control?: NumberControl;
  /** Overrides the ± increment (not the precision). */
  step?: number;
  onChange: (value: number) => void;
  /** Rendered under the control. */
  children?: ReactNode;
}

/**
 * One numeric input as a slider or a stepper, chosen by `numberControlFor`
 * from the parameter's name and the server's range. The saved value is shown
 * as it is; only an edit clamps it.
 */
export default function NumberField({
  title,
  inputKey,
  spec,
  value,
  control,
  step,
  onChange,
  children,
}: NumberFieldProps) {
  const compact = useCompactControls();
  const field = numberFieldFor(spec, inputKey, value, { control, step });
  const write = (next: number) => onChange(spec.kind === 'int' ? Math.round(next) : next);
  const form = useNodeForm();
  const base = compact && form ? (form.defaults.inputs[inputKey] ?? defaultValueOf(spec)) : defaultValueOf(spec);
  const numeric = typeof base === 'number' ? base : typeof base === 'string' && base.trim() ? Number(base) : NaN;
  // Keep the controls at a fixed height. A newly edited stepper must stay under the user's finger.
  const reset =
    Number.isFinite(numeric) && numeric >= (spec.min ?? -Infinity) && numeric <= (spec.max ?? Infinity) ? (
      <View style={{ minHeight: t.height.touch, minWidth: t.height.touch }}>
        {(form ? Number(value) !== numeric : isChangedFromDefault(value, spec)) && (
          <Action
            testID={`run-reset-${inputKey}`}
            kind="text"
            icon={RotateCcw}
            label={`Reset ${title} to ${numeric}`}
            onPress={() => write(numeric)}
          />
        )}
      </View>
    ) : null;
  // A stepper sits beside its name on the Run page; a slider needs the row's width, under its name.
  if (compact && field.control !== 'slider') {
    return (
      <View>
        <SubItem title={title} inline accessory={reset}>
          <NumberInput
            inputKey={inputKey}
            label={title}
            layout="inline"
            value={field.value}
            minValue={field.min}
            maxValue={field.max}
            step={field.step}
            decimalPlaces={field.decimalPlaces}
            onChange={write}
          />
        </SubItem>
        {children}
      </View>
    );
  }
  if (compact)
    return (
      <View>
        <NumberSlider
          inputKey={inputKey}
          label={title}
          heading={
            <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1 }}>
              <Copy style={[t.node.controlText, { fontFamily: t.font.medium, flexShrink: 1 }]}>{title}</Copy>
              {reset}
            </View>
          }
          value={field.value}
          minValue={field.min}
          maxValue={field.max}
          step={field.step}
          decimalPlaces={field.decimalPlaces}
          showButtons={false}
          onChangeEnd={write}
        />
        {children}
      </View>
    );
  return (
    <SubItem title={title} rightComponent={reset}>
      {field.control === 'slider' ? (
        <NumberSlider
          inputKey={inputKey}
          value={field.value}
          minValue={field.min}
          maxValue={field.max}
          step={field.step}
          decimalPlaces={field.decimalPlaces}
          onChangeEnd={write}
        />
      ) : (
        <NumberInput
          inputKey={inputKey}
          value={field.value}
          minValue={field.min}
          maxValue={field.max}
          step={field.step}
          decimalPlaces={field.decimalPlaces}
          onChange={write}
        />
      )}
      {children}
    </SubItem>
  );
}
