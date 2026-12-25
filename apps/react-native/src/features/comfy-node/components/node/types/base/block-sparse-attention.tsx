import { FieldSpec } from '@/features/comfy-node/utils/schema-inputs';
import SchemaNode, { NodeEditorProps, SchemaFieldDef } from '../../common/schema-node';
import { useDynamicComboChange } from '../../common/use-dynamic-combo';

const KEEP_PERCENT: FieldSpec = { kind: 'float', min: 0.5, max: 95, step: 0.5, default: 10 };

/** `selection` (shown as Method) is a dynamic combo; each method brings one setting, as `selection.<input>`. */
const METHOD_CHILDREN: Record<string, Record<string, FieldSpec>> = {
  'sol-attn': { tau: { kind: 'float', min: 0, max: 4, step: 0.05, default: 1.3 } },
  sla: { keep_percent: KEEP_PERCENT },
  vsa: { keep_percent: KEEP_PERCENT },
};

/** Core Model Sparse Attention (`BlockSparseAttention`); the server files the tuning under Advanced. */
export default function BlockSparseAttention(props: NodeEditorProps) {
  const { node, serverId, workflowId } = props;
  const changeMethod = useDynamicComboChange(node, serverId, workflowId, 'selection', METHOD_CHILDREN);

  const fields: SchemaFieldDef[] = [
    {
      inputKey: 'selection',
      title: 'Method',
      fallback: { kind: 'combo', options: Object.keys(METHOD_CHILDREN) },
      labels: { 'sol-attn': 'SOL-Attn', sla: 'SLA', vsa: 'VSA' },
      onChange: changeMethod,
    },
    {
      inputKey: 'selection.tau',
      title: 'Threshold τ (sigmas)',
      fallback: METHOD_CHILDREN['sol-attn'].tau,
      hint: 'Higher is sparser: 1.0 keeps about 16% of blocks exact.',
    },
    { inputKey: 'selection.keep_percent', title: 'Keep (% of blocks)', fallback: KEEP_PERCENT },
    { inputKey: 'start_percent', title: 'Start percent', fallback: { kind: 'float', min: 0, max: 1, step: 0.01 } },
    { inputKey: 'end_percent', title: 'End percent', fallback: { kind: 'float', min: 0, max: 1, step: 0.01 } },
    {
      inputKey: 'dense_blocks',
      title: 'Dense blocks',
      placeholder: 'e.g. 0, 1, 47-49',
      fallback: { kind: 'string', multiline: false },
      advanced: true,
    },
    {
      inputKey: 'min_tokens',
      title: 'Min tokens',
      fallback: { kind: 'int', min: 0, max: 1048576, step: 512 },
      advanced: true,
    },
    {
      inputKey: 'extra_tokens',
      title: 'Extra tokens (0 = off)',
      fallback: { kind: 'int', min: 0, max: 256, step: 64 },
      advanced: true,
    },
    {
      inputKey: 'sink_conditioning',
      title: 'Sink conditioning',
      fallback: { kind: 'combo', options: ['exact_kv', 'exact_kv_and_rows', 'off'] },
      labels: { exact_kv: 'Exact KV', exact_kv_and_rows: 'Exact KV and rows', off: 'Off' },
      advanced: true,
    },
    { inputKey: 'verbose', title: 'Verbose log', fallback: { kind: 'boolean' }, advanced: true },
  ];
  return <SchemaNode {...props} fields={fields} />;
}
