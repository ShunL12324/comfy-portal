import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { useNodeSchemas } from '@/hooks/use-node-schemas';
import { clearNodeSchemaCache, getNodeSchemas, type NodeSchema } from '@/services/node-schema';

jest.mock('@/features/server/stores/server-store', () => ({}));
jest.mock('@/services/network', () => ({}));
jest.mock('@/services/node-schema', () => ({
  ...jest.requireActual('@/services/node-schema'),
  getNodeSchemas: jest.fn(),
}));

type Definitions = Record<string, NodeSchema | null>;
const load = jest.mocked(getNodeSchemas);
function Loaded(_props: { definitions: Definitions }) {
  return null;
}
function Editor({ server, classes }: { server: string; classes: string }) {
  return <Loaded definitions={useNodeSchemas(server, classes)} />;
}

test('never apply a stale definition to a new connection, a changed graph or a cleared cache', async () => {
  const present = { Mask: { inputs: {} } };
  load.mockResolvedValueOnce(present);
  let ui!: ReactTestRenderer;
  await act(async () => {
    ui = create(<Editor server="A" classes="Mask" />);
  });
  const read = () => ui.root.findByType(Loaded).props.definitions;
  expect(read()).toBe(present);
  let finish!: (result: Definitions) => void;
  load.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  act(() => ui.update(<Editor server="B" classes="Mask" />));
  expect(read()).toEqual({});
  const second = { Mask: null, Sampler: { inputs: {} } };
  load.mockResolvedValueOnce(second);
  await act(async () => {
    ui.update(<Editor server="B" classes={'Mask\nSampler'} />);
  });
  expect(read()).toBe(second);
  await act(async () => finish(present));
  expect(read()).toBe(second);
  load.mockRejectedValueOnce(new Error('offline'));
  act(() => clearNodeSchemaCache('B'));
  expect(read()).toEqual({});
  await act(async () => {
    await Promise.resolve();
  });
  expect(read()).toEqual({ Mask: null, Sampler: null });
  expect(load).toHaveBeenLastCalledWith('B', ['Mask', 'Sampler']);
  act(() => ui.unmount());
});
