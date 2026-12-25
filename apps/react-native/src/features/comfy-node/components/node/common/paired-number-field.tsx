import { NumberInput, type NumberInputHandle } from '@/components/self-ui/number-input';
import { Action, Copy } from '@/components/ui/design-system/primitives';
import { designTokens as t } from '@/constants/design-tokens';
import { ArrowLeftRight } from '@/constants/icons';
import { pairedNumberSpecs, swappedPair } from '@/features/comfy-node/utils/schema-inputs';
import { useUpdateInputs } from '@/features/comfy-node/components/node/common/node-form';
import { resolveInputSpec } from '@/services/node-schema';
import { useRef } from 'react';
import { View } from 'react-native';
import SchemaField, { SchemaFieldProps } from './schema-field';

export interface PairedNumberFieldProps extends Omit<SchemaFieldProps, 'control' | 'onChange'> {
  /** The second input, shown to the right of the first. */
  pairKey: string;
  /** The second input's own title, used when the two can't share a row. */
  pairTitle: string;
  /** The shared row's title, e.g. `Width × Height (px)`. */
  rowTitle: string;
  /** Offer a button that swaps the two values, e.g. to flip portrait and landscape. */
  swappable?: boolean;
}

/**
 * Two numbers that are set together, such as width and height, on one row
 * with the same step and units.
 *
 * When either input is linked or missing the pair has nothing to share, so
 * each falls back to its own `SchemaField`, which explains a link itself.
 */
export default function PairedNumberField({
  pairKey,
  pairTitle,
  rowTitle,
  swappable,
  ...props
}: PairedNumberFieldProps) {
  const { node, workflowId, schema, inputKey, title, fallback, step: stepOverride, hint } = props;
  const update = useUpdateInputs();
  const a = useRef<NumberInputHandle>(null);
  const b = useRef<NumberInputHandle>(null);
  const first = node.inputs[inputKey];
  const second = node.inputs[pairKey];

  const pair = pairedNumberSpecs(
    { value: first, spec: resolveInputSpec(schema, inputKey, node.inputs) },
    { value: second, spec: resolveInputSpec(schema, pairKey, node.inputs) },
    fallback,
    stepOverride,
  );

  if (!pair) {
    return (
      <>
        <SchemaField {...props} hint={undefined} />
        <SchemaField {...props} inputKey={pairKey} title={pairTitle} />
      </>
    );
  }

  const entry = (key: string, kind: string, next: number) => ({
    nodeId: node.id,
    inputKey: key,
    value: kind === 'int' ? Math.round(next) : next,
  });
  const swap = () => {
    // Screen readers and a tap on Swap need not blur the active field.
    const [left, right] = swappedPair({
      ...pair,
      first: { ...pair.first, value: a.current?.read() ?? pair.first.value },
      second: { ...pair.second, value: b.current?.read() ?? pair.second.value },
    });
    a.current?.cancel();
    b.current?.cancel();
    update(workflowId, [entry(inputKey, pair.first.spec.kind, left), entry(pairKey, pair.second.spec.kind, right)]);
  };
  const input = (key: string, caption: string, side: typeof pair.first) => (
    <View style={{ flex: 1, minWidth: 0, gap: t.layout.related }}>
      <Copy muted size="label">
        {caption}
      </Copy>
      <NumberInput
        ref={key === inputKey ? a : b}
        label={caption}
        layout="paired"
        inputKey={key}
        value={side.value}
        minValue={Math.max(side.spec.min ?? -Infinity, Number.MIN_SAFE_INTEGER)}
        maxValue={Math.min(side.spec.max ?? Infinity, Number.MAX_SAFE_INTEGER)}
        step={pair.step}
        decimalPlaces={pair.decimalPlaces}
        onChange={(next) => update(workflowId, [entry(key, side.spec.kind, next)])}
      />
    </View>
  );
  return (
    <View style={{ gap: t.layout.related }}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: t.layout.rowY }} accessibilityLabel={rowTitle}>
        {input(inputKey, title, pair.first)}
        {swappable && (
          <View style={{ minHeight: t.node.pairedHeight, justifyContent: 'center' }}>
            <Action testID="run-swap-values" kind="text" icon={ArrowLeftRight} label="Swap values" onPress={swap} />
          </View>
        )}
        {input(pairKey, pairTitle, pair.second)}
      </View>
      {hint && (
        <Copy size="metadata" muted>
          {hint}
        </Copy>
      )}
    </View>
  );
}
