import { checkRunPrompt, runRefusal, withoutUiOnlyNodes } from '@/features/workflow/utils/run-prompt';
import { fakeSchema, fakeWorkflow } from '../fixtures/node-display';

jest.mock('@/features/server/stores/server-store', () => ({ useServersStore: { getState: () => ({ servers: [] }) } }));
jest.mock('@/services/network', () => ({ buildServerUrl: jest.fn(), fetchWithAuth: jest.fn() }));

const workflow = fakeWorkflow();

describe('checkRunPrompt', () => {
  it('queues the workflow itself when nothing is bypassed', () => {
    const check = checkRunPrompt(workflow, { pinnedIds: [], bypassed: [] }, fakeSchema);
    expect(check.prompt).toBe(workflow);
    expect(runRefusal(check, workflow, fakeSchema)).toBeNull();
  });

  it.each([
    ['missing', 'needs a source for Model.'],
    ['4', 'has a loop in its Model input.'],
    ['constructor', 'needs a source for Model.'],
  ])('identifies a broken source %s even without any bypasses', (source, reason) => {
    const graph = fakeWorkflow();
    graph['4'].inputs.model = [source, 0];
    const check = checkRunPrompt(graph, { bypassed: [] }, fakeSchema);
    expect(check.missing).toEqual([{ consumer: '4', input: 'model', self: source === '4' }]);
    expect(runRefusal(check, graph, fakeSchema)).toEqual({
      title: 'Missing input',
      message: 'Detail LoRA ' + reason + ' Check the source in the original workflow.',
    });
    expect(check.prompt).toBe(graph);
  });

  it('omits only the invalid optional socket, leaving both the saved link and other nodes intact', () => {
    const optional = (name: string) => {
      const item = fakeSchema(name);
      if (name !== 'LoraLoaderModelOnly' || !item?.io) return item;
      return { ...item, io: { ...item.io, inputs: item.io.inputs.map((input) => ({ ...input, required: false })) } };
    };
    const graph = fakeWorkflow();
    graph['4'].inputs.model = ['missing', 0];
    const check = checkRunPrompt(graph, { bypassed: [] }, optional);
    expect(runRefusal(check, graph, optional)).toBeNull();
    expect(check.prompt['4'].inputs).not.toHaveProperty('model');
    expect(check.prompt['5']).toBe(graph['5']);
    expect(graph['4'].inputs.model).toEqual(['missing', 0]);
  });

  it('lets a bypass that passes through go', () => {
    const check = checkRunPrompt(workflow, { bypassed: ['5', '12'] }, fakeSchema);
    expect(check.blocking).toEqual([]);
    expect(runRefusal(check, workflow, fakeSchema)).toBeNull();
  });

  it('refuses a run whose bypass cuts a required input, naming the node and the input', () => {
    const check = checkRunPrompt(workflow, { bypassed: ['6'] }, fakeSchema);
    expect(check.blocking).toHaveLength(1);
    expect(runRefusal(check, workflow, fakeSchema)).toEqual({
      title: "Can't queue this run",
      message: 'FluxGuidance needs its conditioning input. Enable Prompt, or bypass FluxGuidance too.',
    });
  });

  it('refuses a run with every output bypassed', () => {
    const check = checkRunPrompt(workflow, { bypassed: ['13', '14'] }, fakeSchema);
    expect(check.noOutputs).toBe(true);
    expect(check.outputBypass).toBe('13');
    expect(runRefusal(check, workflow, fakeSchema)?.message).toMatch(/Every output node is bypassed/);
  });

  it('points to the outermost actual bypass if a nested output is skipped', () => {
    const output = '12:7:3';
    const graph = { [output]: { ...workflow['13'], id: output } };
    const check = checkRunPrompt(graph, { bypassed: ['12:7', '12'], pinnedIds: [output] }, fakeSchema);
    expect(check.noOutputs).toBe(true);
    expect(check.outputBypass).toBe('12');
    expect(checkRunPrompt(graph, { bypassed: ['12:7'] }, fakeSchema).outputBypass).toBe('12:7');
    expect(checkRunPrompt(graph, { bypassed: [] }, fakeSchema).noOutputs).toBe(false);
  });

  it('names a subgraph by its id', () => {
    const cut = { ...workflow, '12:2': { ...workflow['12:2'], inputs: { upscale_model: ['12:1', 0] } } };
    const check = checkRunPrompt(cut, { bypassed: ['12'] }, fakeSchema);
    expect(runRefusal(check, cut, fakeSchema)?.message).toBe(
      'SaveImage needs its images input. Enable Subgraph 12, or bypass SaveImage too.',
    );
  });
});

describe('withoutUiOnlyNodes', () => {
  it('leaves notes and rgthree relays out of the prompt', () => {
    const workflow = fakeWorkflow();
    const withNotes = {
      ...workflow,
      '90': { id: '90', class_type: 'Note', inputs: { text: 'a fake note' }, _meta: undefined },
      '91': { id: '91', class_type: 'MarkdownNote', inputs: {}, _meta: undefined },
      '92': { id: '92', class_type: 'Mute / Bypass Relay (rgthree)', inputs: {}, _meta: undefined },
    };
    expect(withoutUiOnlyNodes(withNotes)).toEqual(workflow);
  });

  it('returns the same workflow when it has none', () => {
    const workflow = fakeWorkflow();
    expect(withoutUiOnlyNodes(workflow)).toBe(workflow);
  });
});
