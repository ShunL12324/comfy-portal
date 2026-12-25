import { Input, InputField } from '@/components/ui/input';
import { Sheet } from '@/components/ui/design-system/overlays';
import { PressSurface } from '@/components/ui/design-system/press-surface';
import { Action, Copy, useDesign } from '@/components/ui/design-system/primitives';
import { designTokens as t } from '@/constants/design-tokens';
import { ArrowLeftRight, ChevronRight, Maximize2 } from '@/constants/icons';
import { latentPresets, sizeError, type LatentSize } from '@/features/comfy-node/utils/latent-presets';
import { NumberSpec, pickFieldSpec } from '@/features/comfy-node/utils/schema-inputs';
import { type Node } from '@/features/workflow/types';
import { NodeSchema, resolveInputSpec } from '@/services/node-schema';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import PairedNumberField from './paired-number-field';
import { useUpdateInputs } from './node-form';

interface LatentSizeFieldProps {
  node: Node;
  serverId: string;
  workflowId: string;
  schema: NodeSchema | null;
  /** The node's declared width and height, standing in until the server's definition loads. */
  fallback: { width: NumberSpec; height: NumberSpec };
}

/** One atomic change inside the surrounding node draft. */
export default function LatentSizeField({ node, serverId, workflowId, schema, fallback }: LatentSizeFieldProps) {
  const update = useUpdateInputs();
  const c = useDesign();
  const [open, setOpen] = useState(false);
  const { width, height } = node.inputs;
  const editable = typeof width === 'number' && typeof height === 'number';

  const specOf = (key: 'width' | 'height'): NumberSpec => {
    const spec = pickFieldSpec(resolveInputSpec(schema, key, node.inputs), fallback[key]);
    return spec.kind === 'int' || spec.kind === 'float' ? spec : fallback[key];
  };
  const widthSpec = specOf('width');
  const heightSpec = specOf('height');
  if (!editable) {
    return (
      <PairedNumberField
        node={node}
        serverId={serverId}
        workflowId={workflowId}
        schema={schema}
        inputKey="width"
        title="Width (px)"
        fallback={fallback.width}
        pairKey="height"
        pairTitle="Height (px)"
        rowTitle="Width × Height (px)"
        swappable
      />
    );
  }

  return (
    <View>
      <PressSurface
        testID="latent-size-row"
        feedback="row"
        accessibilityRole="button"
        accessibilityLabel={`Canvas, ${width} by ${height}`}
        accessibilityHint="Opens presets, width and height"
        onPress={() => setOpen(true)}
        outerStyle={{ marginHorizontal: -t.layout.rowY }}
        style={{
          paddingHorizontal: t.layout.rowY,
          minHeight: t.height.field,
          flexDirection: 'row',
          alignItems: 'center',
          gap: t.node.inlineGap,
        }}
      >
        <Maximize2 color={c.secondary} size={t.icon.large} />
        <Copy style={[t.node.controlText, { fontFamily: t.font.medium, flex: 1 }]}>Canvas</Copy>
        <Copy muted style={{ fontVariant: ['tabular-nums'] }}>{`${width} × ${height}`}</Copy>
        <ChevronRight size={t.icon.control} color={c.faint} />
      </PressSurface>
      <CanvasSheet
        open={open}
        onClose={() => setOpen(false)}
        current={{ width, height }}
        widthSpec={widthSpec}
        heightSpec={heightSpec}
        onApply={(next) => {
          const changes = (['width', 'height'] as const).flatMap((inputKey) =>
            next[inputKey] === node.inputs[inputKey] ? [] : [{ nodeId: node.id, inputKey, value: next[inputKey] }],
          );
          if (changes.length) update(workflowId, changes);
          setOpen(false);
        }}
      />
    </View>
  );
}

type CanvasProps = {
  open: boolean;
  onClose: () => void;
  current: LatentSize;
  widthSpec: NumberSpec;
  heightSpec: NumberSpec;
  limit?: number;
  onApply: (size: LatentSize) => void;
};

export function CanvasSheet({ open, onClose, current, widthSpec, heightSpec, limit, onApply }: CanvasProps) {
  const c = useDesign();
  const [state, setState] = useState(() => ({
    open,
    width: String(current.width),
    height: String(current.height),
    error: '',
  }));
  if (state.open !== open)
    setState(
      open ? { open, width: String(current.width), height: String(current.height), error: '' } : { ...state, open },
    );
  const { width, height, error } = state;
  const dirty = width !== String(current.width) || height !== String(current.height);
  const choices = latentPresets(widthSpec, heightSpec, limit);
  const change = (w: string, h: string) => setState({ open, width: w, height: h, error: '' });
  const save = () => {
    const issue = sizeError(state, widthSpec, heightSpec, limit);
    if (issue) return setState({ ...state, error: issue });
    onApply({ width: Number(width), height: Number(height) });
  };
  const side = (key: 'width' | 'height', label: string) => (
    <View style={{ flex: 1, minWidth: 0, gap: t.layout.related }}>
      <Copy size="label" style={{ fontFamily: t.font.medium }}>
        {label}
      </Copy>
      <Input
        variant="outline"
        chrome={false}
        style={{ minHeight: t.height.field, borderWidth: 0, borderRadius: t.radius.control, backgroundColor: c.well }}
      >
        <InputField
          testID={'canvas-' + key}
          accessibilityLabel={label}
          keyboardType="number-pad"
          value={state[key]}
          selectTextOnFocus
          style={{
            paddingHorizontal: t.node.inset,
            fontSize: t.type.body,
            fontVariant: ['tabular-nums'],
            color: c.ink,
          }}
          onChangeText={(text) => setState((old) => ({ ...old, [key]: text, error: '' }))}
        />
      </Input>
    </View>
  );
  return (
    <Sheet open={open} onClose={onClose} title="Canvas" dirty={dirty}>
      {limit !== undefined && <Copy muted>Under {limit.toLocaleString('en-US')} pixels</Copy>}
      {choices.length > 0 && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.layout.related }}>
          {choices.map((p) => {
            const selected = +width === p.width && +height === p.height;
            const scale = t.height.small / Math.max(p.width, p.height);
            return (
              <PressSurface
                key={p.label}
                testID={'canvas-preset-' + p.label}
                accessibilityRole="button"
                accessibilityLabel={`${p.label}, ${p.width} × ${p.height}`}
                accessibilityState={{ selected }}
                onPress={() => change(String(p.width), String(p.height))}
                outerStyle={{ flex: 1, minWidth: t.height.field }}
                style={{
                  backgroundColor: c.well,
                  borderWidth: t.node.choiceStroke,
                  borderColor: selected ? c.ink : 'transparent',
                  borderRadius: t.radius.control,
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: t.layout.related,
                  paddingVertical: t.layout.rowY,
                }}
              >
                <View style={{ height: t.height.small, justifyContent: 'center' }}>
                  <View
                    style={{
                      width: p.width * scale,
                      height: p.height * scale,
                      borderWidth: StyleSheet.hairlineWidth,
                      borderColor: c.ink,
                      borderRadius: t.layout.label,
                      backgroundColor: c.card,
                    }}
                  />
                </View>
                <Copy size="metadata" muted>
                  {p.label}
                </Copy>
              </PressSurface>
            );
          })}
        </View>
      )}
      <View
        style={{ flexDirection: 'row', alignItems: 'flex-end', gap: t.layout.related, marginVertical: t.layout.field }}
      >
        {side('width', 'Width')}
        <View style={{ minHeight: t.height.field, justifyContent: 'center' }}>
          <Action
            testID="latent-size-swap"
            kind="text"
            icon={ArrowLeftRight}
            label="Swap width and height"
            disabled={width === height}
            onPress={() => change(height, width)}
          />
        </View>
        {side('height', 'Height')}
      </View>
      {!!error && (
        <Copy size="label" style={{ color: c.danger }} accessibilityRole="alert">
          {error}
        </Copy>
      )}
      <Action testID="latent-size-apply" kind="primary" fill onPress={save}>
        Set size
      </Action>
    </Sheet>
  );
}
