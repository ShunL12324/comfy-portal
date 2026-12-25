import { ModelSelector } from '@/components/common/selectors/model';
import { OptionSelector } from '@/components/common/selectors/option-selector';
import { NativeSegments, NativeSwitch } from '@/components/ui/design-system/native-controls';
import { Copy, useDesign } from '@/components/ui/design-system/primitives';
import { ControlDensityProvider } from '@/components/ui/design-system/control-density';
import { Input, InputField } from '@/components/ui/input';
import { NumberControl } from '@/features/comfy-node/utils/number-control';
import { FieldSpec, comboOptions, pickFieldSpec } from '@/features/comfy-node/utils/schema-inputs';
import { useUpdateInput } from '@/features/comfy-node/components/node/common/node-form';
import { Node } from '@/features/workflow/types';
import { NodeSchema, resolveInputSpec } from '@/services/node-schema';
import { ReactNode, useCallback } from 'react';
import { View } from 'react-native';
import ColorField from './color-field';
import NumberField from './number-field';
import PromptField from './prompt-field';
import SubItem from './sub-item';
import { designTokens as t } from '@/constants/design-tokens';

export interface SchemaFieldProps {
  node: Node;
  workflowId: string;
  serverId: string;
  /** The node's server definition; `null` while loading or unavailable. */
  schema: NodeSchema | null;
  inputKey: string;
  title: string;
  /** Shape to render while the schema loads, or if the server can't say. */
  fallback: FieldSpec;
  /** Overrides the slider/stepper choice `numberControlFor` makes from the name and range. */
  control?: NumberControl;
  /** Overrides the increment (not the precision) when the node's is impractically fine. */
  step?: number;
  /**
   * Display labels for combo values; the stored value never changes. A boolean with `true` and `false`
   * labels (or the node's own `label_on` / `label_off`) becomes a two-way segmented choice.
   */
  labels?: Record<string, string>;
  /** Model folders behind a combo, which then gets the model picker. */
  modelFolders?: string | string[];
  /** Mask a single-line string (API keys). */
  secure?: boolean;
  placeholder?: string;
  /** One line under the control. Use sparingly. */
  hint?: ReactNode;
  /** Zero can delegate a rate, dimension or duration to the source file. */
  zeroHint?: string;
  /** Replaces the default write, e.g. to fan a combo change out to its children. */
  onChange?: (value: unknown) => void;
}

/**
 * One node input, rendered from the server's definition.
 *
 * Hand-written node editors choose which inputs to show, in what order and
 * under what title; this decides the control. The server supplies the truth
 * — ranges, combo options, defaults — and the editor's fallback stands in
 * until it arrives. An input the workflow doesn't carry renders nothing, and a
 * linked one explains itself instead of offering a control that would write
 * over the link.
 */
export default function SchemaField({
  node,
  workflowId,
  serverId,
  schema,
  inputKey,
  title,
  fallback,
  control,
  step: stepOverride,
  labels,
  modelFolders,
  secure,
  placeholder,
  hint,
  zeroHint,
  onChange,
}: SchemaFieldProps) {
  const c = useDesign();
  const updateNodeInput = useUpdateInput();
  const value = node.inputs[inputKey];

  const setValue = useCallback(
    (next: unknown) => (onChange ? onChange(next) : updateNodeInput(workflowId, node.id, inputKey, next)),
    [onChange, updateNodeInput, workflowId, node.id, inputKey],
  );

  if (value === undefined) return null;

  if (Array.isArray(value)) {
    // SubItem replaces its children with the "linked to other nodes" note.
    return (
      <SubItem title={title} node={node} dependencies={[inputKey]}>
        <View />
      </SubItem>
    );
  }

  const spec = pickFieldSpec(resolveInputSpec(schema, inputKey, node.inputs), fallback);
  // Frame counts and the currently advertised increment travel together.
  const fps = node.class_type === 'WanImageToVideo' ? 16 : node.class_type?.startsWith('MiniMaxH3') ? 24 : undefined;
  if (inputKey === 'length' && fps && typeof value === 'number' && spec.kind === 'int') {
    const duration = Number((value / fps).toFixed(2));
    hint = `${duration} ${duration === 1 ? 'second' : 'seconds'} at ${fps} fps · step ${spec.step ?? 1}`;
  }
  if (zeroHint && (value === 0 || value === '0')) hint = zeroHint;
  const hintLine = hint ? (
    <Copy size="metadata" muted style={{ marginTop: t.node.labelGap }}>
      {hint}
    </Copy>
  ) : null;

  switch (spec.kind) {
    case 'combo': {
      const current = value == null ? '' : String(value);
      if (modelFolders) {
        return (
          <SubItem title={title} choice>
            <ModelSelector
              fieldTitle={title}
              value={current}
              onChange={setValue}
              type={modelFolders}
              classType={node.class_type}
              inputName={inputKey}
              serverId={serverId}
            />
            {hintLine}
          </SubItem>
        );
      }
      const options = comboOptions(spec.options, current, labels);
      return (
        <SubItem title={title} choice>
          <OptionSelector
            value={current}
            onChange={setValue}
            options={options}
            title={title}
            showSearch
            allowCustom={spec.custom}
          />
          {hintLine}
        </SubItem>
      );
    }

    case 'int':
    case 'float':
      if (spec.display === 'color') {
        return (
          <ColorField inputKey={inputKey} title={title} value={value} onChange={setValue}>
            {hintLine}
          </ColorField>
        );
      }
      return (
        <NumberField
          title={title}
          inputKey={inputKey}
          spec={spec}
          value={value}
          control={control}
          step={stepOverride}
          onChange={setValue}
        >
          {hintLine}
        </NumberField>
      );

    case 'boolean': {
      const on = value === true || value === 1;
      const labelOn = labels?.true ?? spec.labelOn;
      const labelOff = labels?.false ?? spec.labelOff;
      if (labelOn && labelOff && labelOn !== labelOff) {
        return (
          <SubItem title={title}>
            <NativeSegments
              strong
              label={title}
              options={[labelOff, labelOn]}
              value={on ? labelOn : labelOff}
              onChange={(next) => setValue(next === labelOn)}
            />
            {hintLine}
          </SubItem>
        );
      }
      return (
        <View>
          <SubItem title={title} rightComponent={<NativeSwitch label={title} value={on} onValueChange={setValue} />} />
          {hintLine}
        </View>
      );
    }

    case 'string': {
      const text = value == null ? '' : String(value);
      if (!spec.multiline || secure) {
        return (
          <SubItem title={title}>
            <ControlDensityProvider value="default">
              <Input
                variant="outline"
                style={{
                  minHeight: t.height.field,
                  borderRadius: t.radius.control,
                  backgroundColor: c.well,
                }}
              >
                <InputField
                  accessibilityLabel={title}
                  placeholder={placeholder ?? title}
                  style={{ paddingHorizontal: t.node.inset, color: c.ink, fontSize: t.type.body }}
                  value={text}
                  onChangeText={setValue}
                  secureTextEntry={secure}
                  autoCapitalize="none"
                  autoCorrect={false}
                />
              </Input>
            </ControlDensityProvider>
            {hintLine}
          </SubItem>
        );
      }
      // Every multiline string is the one prompt field, with focus mode in the Run list.
      return (
        <PromptField
          node={node}
          workflowId={workflowId}
          inputKey={inputKey}
          title={title}
          placeholder={placeholder}
          onCommit={setValue}
          hint={hint}
        />
      );
    }
  }
}
