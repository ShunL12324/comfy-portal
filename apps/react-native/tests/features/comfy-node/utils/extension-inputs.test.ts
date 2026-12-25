import { extensionInputs } from '@/features/comfy-node/utils/extension-inputs';
jest.mock('@/services/node-schema', () => ({ resolveInputSpec: (schema: any, key: string) => schema?.inputs[key] }));
const custom = (inputs: Record<string, unknown>) => ({ id: '1', class_type: 'ThirdParty', _meta: undefined, inputs });
test('groups XY once and leaves links, hidden sockets, secrets and structures safe', () => {
  const { fields, readOnly } = extensionInputs(
    custom({
      x: 35,
      y: 0,
      image: ['10', 1],
      origin: 5,
      private_note: 'private',
      token: 'abc',
      metadata: { secret: 's' },
    }),
    {
      inputs: {
        x: { kind: 'int' },
        y: { kind: 'int' },
        origin: { kind: 'link' },
        private_note: { kind: 'string', hidden: true, multiline: false },
        token: { kind: 'string', multiline: true },
      },
    },
  );
  expect(fields.map((f) => f.inputKey)).toEqual(['x', 'token']);
  expect(fields[0].pairedWith).toEqual(expect.objectContaining({ inputKey: 'y', swappable: true }));
  expect(fields[1].secure).toBe(true);
  expect(readOnly).toEqual(['Metadata']);
  expect(JSON.stringify({ fields, readOnly })).not.toContain('abc');
});
test('an extension without a schema remains editable by value type', () => {
  const { fields } = extensionInputs(
    custom({ seed: 0, amount: 0.5, text: 'one\ntwo', enabled: false, caption: 'Silver' }),
    null,
  );
  expect(fields.map((f) => f.fallback.kind)).toEqual(['int', 'float', 'string', 'boolean', 'string']);
  expect(fields[2].fallback).toEqual({ kind: 'string', multiline: true });
});
test('retains the existing value rather than silently substituting the first offered model', () => {
  const { fields } = extensionInputs(custom({ lora_name: 'old.safetensors' }), {
    inputs: { lora_name: { kind: 'combo', options: ['new.safetensors'] } },
  });
  expect(fields[0]).toMatchObject({ modelFolders: 'loras', hint: 'Current value is not in the server list.' });
});
