import SchemaNode, { NodeEditorProps, SchemaFieldDef } from '../../common/schema-node';
import SeedControl from '../../common/seed-control';

/**
 * The generation, input and media settings, which the desktop UI keeps
 * behind its own toggle. Marked here so they collapse even before the
 * server's definition (and its `advanced` flags) arrives.
 */
const SETTINGS: SchemaFieldDef[] = (
  [
    {
      inputKey: 'temperature',
      title: 'Temperature',
      hint: '−1 uses the provider default.',
      fallback: { kind: 'float', min: -1, max: 2, step: 0.01 },
    },
    {
      inputKey: 'max_tokens',
      title: 'Max tokens',
      fallback: { kind: 'int', min: 0, max: 1000000, step: 1 },
    },
    {
      inputKey: 'reasoning_effort',
      title: 'Reasoning effort',
      fallback: { kind: 'combo', options: ['default', 'none', 'low', 'medium', 'high', 'max'] },
    },
    {
      inputKey: 'input_mode',
      title: 'Input mode',
      fallback: { kind: 'combo', options: ['join', 'separate_messages'] },
      labels: { join: 'Join into one message', separate_messages: 'Separate messages' },
    },
    {
      inputKey: 'separator',
      title: 'Separator',
      fallback: { kind: 'string', multiline: false },
      visible: (inputs) => inputs.input_mode !== 'separate_messages',
    },
    {
      inputKey: 'timeout',
      title: 'Timeout (s)',
      fallback: { kind: 'int', min: 5, max: 3600, step: 1 },
    },
    {
      inputKey: 'image_detail',
      title: 'Image detail',
      fallback: { kind: 'combo', options: ['auto', 'low', 'high'] },
    },
    {
      inputKey: 'image_format',
      title: 'Image format',
      fallback: { kind: 'combo', options: ['jpeg', 'png', 'webp'] },
    },
    {
      inputKey: 'image_max_side',
      title: 'Image max side (px, 0 = full size)',
      step: 64,
      fallback: { kind: 'int', min: 0, max: 8192, step: 64 },
    },
    {
      inputKey: 'video_max_mb',
      title: 'Video max (MB)',
      fallback: { kind: 'int', min: 1, max: 500, step: 1 },
    },
  ] satisfies SchemaFieldDef[]
).map((field) => ({ ...field, advanced: !['temperature', 'max_tokens', 'reasoning_effort'].includes(field.inputKey) }));

const FIELDS: SchemaFieldDef[] = [
  {
    inputKey: 'base_url',
    title: 'Base URL',
    placeholder: 'https://api.openai.com/v1',
    fallback: { kind: 'string', multiline: false },
  },
  {
    inputKey: 'api_key',
    title: 'API key',
    placeholder: 'sk-... or env:VARIABLE',
    secure: true,
    fallback: { kind: 'string', multiline: false },
    hint: 'Saved in this workflow. Leave blank to use the server’s environment.',
  },
  {
    inputKey: 'model',
    title: 'Model',
    placeholder: 'Model id',
    fallback: { kind: 'string', multiline: false },
  },
  ...SETTINGS,
  {
    inputKey: 'system_prompt',
    title: 'System prompt',
    placeholder: 'Optional instructions',
    fallback: { kind: 'string', multiline: true },
  },
  { inputKey: 'reuse_last_result', title: 'Reuse last answer', fallback: { kind: 'boolean' } },
];

/**
 * An OpenAI-compatible chat call. The prompt parts and images are wired in;
 * the connection, model and generation settings are here.
 *
 * `model` is a combo on the server, but its options are filled client-side by
 * the desktop UI's "Refresh models" button, so the server's own list is only
 * a placeholder — the model id is typed instead.
 */
export default function OpenAICompatibleChat(props: NodeEditorProps) {
  const { node, workflowId } = props;
  return (
    <SchemaNode
      {...props}
      fields={
        node.inputs.max_tokens === 0
          ? FIELDS.map((field) => (field.inputKey === 'max_tokens' ? { ...field, hint: 'Provider default' } : field))
          : FIELDS
      }
      footer={() =>
        node.inputs.seed !== undefined ? (
          <SeedControl node={node} workflowId={workflowId} inputKey="seed" title="Seed" />
        ) : null
      }
    />
  );
}
