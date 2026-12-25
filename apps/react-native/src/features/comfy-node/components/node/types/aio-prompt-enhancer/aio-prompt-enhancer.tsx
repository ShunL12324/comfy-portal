import SchemaNode, { NodeEditorProps, SchemaFieldDef } from '../../common/schema-node';
import PromptField from '../../common/prompt-field';

type Inputs = NodeEditorProps['node']['inputs'];
/** A ComfyUI text model runs on the server itself: no endpoint or key. */
const usesEndpoint = (inputs: Inputs) => inputs.api_format !== 'comfy_local';

/**
 * The connection follows the source prompt. The key is masked; it is stored in the workflow (and
 * the image metadata), as the node itself says.
 */
const CONNECTION_FIELDS: SchemaFieldDef[] = [
  {
    inputKey: 'api_format',
    title: 'API format',
    fallback: {
      kind: 'combo',
      options: ['openai_compatible', 'openai_responses', 'anthropic', 'gemini', 'comfy_local'],
      default: 'openai_compatible',
    },
    labels: {
      openai_compatible: 'OpenAI compatible',
      openai_responses: 'OpenAI Responses',
      anthropic: 'Anthropic',
      gemini: 'Gemini',
      comfy_local: 'ComfyUI text model',
    },
    advanced: false,
  },
  {
    inputKey: 'base_url',
    title: 'Base URL',
    placeholder: 'Empty = the official endpoint',
    fallback: { kind: 'string', multiline: false, default: '' },
    visible: usesEndpoint,
    advanced: false,
  },
  {
    inputKey: 'api_key',
    title: 'API key',
    placeholder: 'Key or env:VARIABLE',
    secure: true,
    fallback: { kind: 'string', multiline: false, default: '' },
    hint: 'Saved in this workflow and image metadata. Use env:NAME for a server variable.',
    visible: usesEndpoint,
    advanced: false,
  },
  {
    inputKey: 'image_max_side',
    title: 'Image max side (px, 0 = original)',
    fallback: { kind: 'int', min: 0, max: 8192, step: 1, default: 1024 },
    advanced: true,
  },
  {
    inputKey: 'timeout',
    title: 'Timeout (s)',
    fallback: { kind: 'int', min: 10, max: 3600, default: 300 },
    advanced: true,
  },
];

const FIELDS: SchemaFieldDef[] = [
  // The prompt is a socket; a literal one (an older workflow) gets the prompt field in the header.
  {
    inputKey: 'prompt',
    title: 'Prompt',
    fallback: { kind: 'string', multiline: true },
    visible: (inputs) => Array.isArray(inputs.prompt),
  },
  ...CONNECTION_FIELDS,
  { inputKey: 'model', title: 'Model', placeholder: 'Model id', fallback: { kind: 'string', multiline: false } },
  { inputKey: 'preset', title: 'Preset', fallback: { kind: 'combo', options: ['none (no system prompt)'] } },
  {
    inputKey: 'system_prompt',
    title: 'System prompt',
    fallback: { kind: 'string', multiline: true },
    visible: (inputs) => typeof inputs.preset !== 'string' || inputs.preset.startsWith('custom'),
  },

  {
    inputKey: 'effort',
    title: 'Reasoning effort',
    fallback: { kind: 'combo', options: ['auto', 'none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] },
    labels: {
      auto: 'Auto',
      none: 'None',
      minimal: 'Minimal',
      low: 'Low',
      medium: 'Medium',
      high: 'High',
      xhigh: 'Extra high',
      max: 'Max',
    },
  },
  {
    inputKey: 'temperature',
    title: 'Temperature',
    fallback: { kind: 'float', min: 0, max: 2, step: 0.05, default: 1 },
  },
];

/** AIO Prompt Enhancer: rewrites the wired prompt with an LLM. */
export default function AIOPromptEnhancer(props: NodeEditorProps) {
  const { node, workflowId } = props;
  return (
    <SchemaNode
      {...props}
      fields={FIELDS}
      header={() =>
        typeof node.inputs.prompt === 'string' ? (
          <PromptField node={node} workflowId={workflowId} inputKey="prompt" title="Prompt" />
        ) : null
      }
    />
  );
}
