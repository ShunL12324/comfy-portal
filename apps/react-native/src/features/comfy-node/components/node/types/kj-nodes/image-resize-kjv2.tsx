import { useState } from 'react';
import { Copy, useDesign } from '@/components/ui/design-system/primitives';
import { Input, InputField } from '@/components/ui/input';
import { designTokens as t } from '@/constants/design-tokens';
import { useNodeForm, usePendingNode, useUpdateInput } from '../../common/node-form';
import SchemaNode, { type NodeEditorProps, type SchemaFieldDef } from '../../common/schema-node';
import SubItem from '../../common/sub-item';

const fields: SchemaFieldDef[] = [
  {
    inputKey: 'keep_proportion',
    title: 'Keep proportion',
    fallback: {
      kind: 'combo',
      options: ['stretch', 'resize', 'pad', 'pad_edge', 'pad_edge_pixel', 'crop', 'pillarbox_blur', 'total_pixels'],
    },
  },
  {
    inputKey: 'crop_position',
    title: 'Crop position',
    visible: (inputs) => inputs.keep_proportion === 'crop',
    fallback: { kind: 'combo', options: ['center', 'top', 'bottom', 'left', 'right'] },
  },
  { inputKey: 'divisible_by', title: 'Divisible by', fallback: { kind: 'int', min: 1, max: 128, step: 1 } },
  {
    inputKey: 'upscale_method',
    title: 'Method',
    fallback: { kind: 'combo', options: ['nearest-exact', 'bilinear', 'area', 'bicubic', 'lanczos'] },
  },
  { inputKey: 'device', title: 'Device', fallback: { kind: 'combo', options: ['cpu', 'gpu'] } },
];

// A dimension can be zero (derive from the other side). Empty is a draft, never a zero.
function Pixels({ node, workflowId, side, title }: NodeEditorProps & { side: 'width' | 'height'; title: string }) {
  const form = useNodeForm();
  const pending = usePendingNode(form);
  const setInput = useUpdateInput();
  const value = node.inputs[side];
  const c = useDesign();
  const [typed, setTyped] = useState<string>();
  const error = pending?.invalid[side];
  const change = (text: string) => {
    const valid = /^\d+$/.test(text) && Number.isSafeInteger(Number(text));
    setTyped(valid ? undefined : text);
    form?.invalidate(side, valid ? undefined : 'Enter a width and height in pixels.');
    if (valid) setInput(workflowId, node.id, side, typeof value === 'string' ? text : Number(text));
  };
  return (
    <SubItem title={title} node={node} dependencies={[side]}>
      <Input variant="outline" isInvalid={!!error} style={{ minHeight: t.height.field }}>
        <InputField
          accessibilityLabel={title}
          placeholder={title}
          keyboardType="number-pad"
          value={typed ?? String(value ?? '')}
          onChangeText={change}
          style={{ paddingHorizontal: t.node.inset, color: c.ink, fontSize: t.type.body }}
        />
      </Input>
      {error && (
        <Copy accessibilityRole="alert" size="metadata" style={{ color: c.danger }}>
          {error}
        </Copy>
      )}
    </SubItem>
  );
}
export default function ImageResizeKJv2(props: NodeEditorProps) {
  return (
    <SchemaNode
      {...props}
      fields={fields}
      header={() => (
        <>
          <Pixels {...props} side="width" title="Width" />
          <Pixels {...props} side="height" title="Height" />
        </>
      )}
    />
  );
}
