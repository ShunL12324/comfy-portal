import SchemaNode, { NodeEditorProps, SchemaFieldDef } from '../../common/schema-node';

const halts = (inputs: NodeEditorProps['node']['inputs']) => inputs.disable !== true;

/**
 * ControlFlowUtils' Halt Execution: stops the run where it sits unless
 * disabled. How it stops only matters while it can.
 */
const FIELDS: SchemaFieldDef[] = [
  {
    inputKey: 'disable',
    title: 'Disabled',
    fallback: { kind: 'boolean', default: false },
    hint: 'When disabled, the input passes through.',
  },
  {
    inputKey: 'method',
    title: 'Method',
    fallback: { kind: 'boolean', default: false },
    labels: { false: 'Cancel prompt', true: 'Block execution' },
    hint: 'Block execution stops only the nodes after this one.',
    visible: halts,
  },
  { inputKey: 'clear_queue', title: 'Clear the queue', fallback: { kind: 'boolean', default: false }, visible: halts },
  {
    inputKey: 'alert_on_trigger',
    title: 'Alert when it halts',
    fallback: { kind: 'boolean', default: false },
    visible: halts,
  },
];

export default function HaltExecution(props: NodeEditorProps) {
  return <SchemaNode {...props} fields={FIELDS} />;
}
