import { applyBypass, bypassInputs, previewBypass, typesMatch } from '@/features/workflow/utils/apply-bypass';
import type { Node, Workflow } from '@/features/workflow/types';
import { fakeIO, fakeWorkflow } from '../fixtures/node-display';

describe('typesMatch', () => {
  it('matches equal types, any-type and unions', () => {
    expect(typesMatch('MODEL', 'MODEL')).toBe(true);
    expect(typesMatch('MODEL', 'CLIP')).toBe(false);
    expect(typesMatch('*', 'CLIP')).toBe(true);
    expect(typesMatch('IMAGE,MASK', 'MASK')).toBe(true);
  });
});

describe('applyBypass', () => {
  it('returns the prompt itself when nothing is bypassed', () => {
    const prompt = fakeWorkflow();
    const result = applyBypass(prompt, [], fakeIO);
    expect(result.prompt).toBe(prompt);
    expect(result.dropped).toEqual([]);
  });

  it('drops a bypassed LoRA and passes its model through', () => {
    const prompt = fakeWorkflow();
    const result = applyBypass(prompt, ['5'], fakeIO);
    expect(result.prompt['5']).toBeUndefined();
    expect(result.prompt['10'].inputs.model).toEqual(['4', 0]);
    expect(result.passes['5']).toEqual([{ type: 'MODEL', from: ['4', 0] }]);
    expect(result.dropped).toEqual([]);
    // Nodes it didn't touch keep their objects, and the source is never changed.
    expect(result.prompt['6']).toBe(prompt['6']);
    expect(prompt['10'].inputs.model).toEqual(['5', 0]);
  });

  it('resolves a chain of bypassed nodes back to the model', () => {
    const result = applyBypass(fakeWorkflow(), ['4', '5'], fakeIO);
    expect(result.prompt['10'].inputs.model).toEqual(['1', 0]);
    expect(result.passes['4']).toEqual([{ type: 'MODEL', from: ['1', 0] }]);
    expect(result.passes['5']).toEqual([{ type: 'MODEL', from: ['1', 0] }]);
  });

  it('uses the same slot when its type matches, else the first input of the type', () => {
    const prompt: Workflow = {
      '1': { id: '1', class_type: 'CheckpointLoaderSimple', inputs: {}, _meta: undefined },
      '2': { id: '2', class_type: 'LoraLoader', inputs: { model: ['1', 0], clip: ['1', 1] }, _meta: undefined },
      '3': { id: '3', class_type: 'CLIPTextEncode', inputs: { clip: ['2', 1], text: 'x' }, _meta: undefined },
      '4': { id: '4', class_type: 'KSampler', inputs: { model: ['2', 0], positive: ['3', 0] }, _meta: undefined },
    };
    const io = (node: Node) =>
      node.class_type === 'CheckpointLoaderSimple'
        ? { inputs: [], outputs: ['MODEL', 'CLIP'], outputNode: false }
        : fakeIO(node);
    const result = applyBypass(prompt, ['2'], io);
    expect(result.prompt['4'].inputs.model).toEqual(['1', 0]);
    expect(result.prompt['3'].inputs.clip).toEqual(['1', 1]);

    // Slot 0 is MODEL, so a CLIP output takes the first CLIP input instead.
    const odd = (node: Node) =>
      node.class_type === 'LoraLoader'
        ? {
            inputs: [
              { name: 'model', type: 'MODEL', required: true, widget: false },
              { name: 'clip', type: 'CLIP', required: true, widget: false },
            ],
            outputs: ['CLIP'],
            outputNode: false,
          }
        : io(node);
    const crossed = { ...prompt, '3': { ...prompt['3'], inputs: { clip: ['2', 0], text: 'x' } } };
    expect(applyBypass(crossed, ['2'], odd).prompt['3'].inputs.clip).toEqual(['1', 1]);
  });

  it('cuts links nothing can replace and says which and whether they were required', () => {
    const result = applyBypass(fakeWorkflow(), ['6'], fakeIO);
    expect(result.prompt['7'].inputs.conditioning).toBeUndefined();
    expect(result.prompt['7'].inputs.guidance).toBe(3.5);
    expect(result.dropped).toEqual([
      { consumer: '7', input: 'conditioning', required: true, type: 'CONDITIONING', bypass: '6' },
    ]);
    expect(result.passes['6']).toEqual([{ type: 'CONDITIONING', from: null }]);
  });

  it('marks optional inputs it cuts as optional', () => {
    const prompt: Workflow = {
      '1': { id: '1', class_type: 'MaskSource', inputs: {}, _meta: undefined },
      '2': { id: '2', class_type: 'MaskSource', inputs: {}, _meta: undefined },
      '3': { id: '3', class_type: 'Consumer', inputs: { mask: ['2', 0] }, _meta: undefined },
    };
    const io = (node: Node) =>
      node.class_type === 'Consumer'
        ? { inputs: [{ name: 'mask', type: 'MASK', required: false, widget: false }], outputs: [], outputNode: true }
        : { inputs: [], outputs: ['MASK'], outputNode: false };
    expect(applyBypass(prompt, ['2'], io).dropped).toEqual([
      { consumer: '3', input: 'mask', required: false, type: 'MASK', bypass: '2' },
    ]);
  });

  it('bypasses a subgraph as one unit, from the links entering to the links leaving', () => {
    const result = applyBypass(fakeWorkflow(), ['12'], fakeIO);
    expect(Object.keys(result.prompt).filter((id) => id.startsWith('12'))).toEqual([]);
    expect(result.prompt['13'].inputs.images).toEqual(['11', 0]);
    expect(result.passes['12']).toEqual([{ type: 'IMAGE', from: ['11', 0] }]);
    expect(result.removed).toEqual(new Set(['12:1', '12:2', '12:3', '12:7:1', '12:7:2']));
  });

  it('treats a nested bypass inside a bypassed subgraph as part of the outer unit', () => {
    const result = applyBypass(fakeWorkflow(), ['12:7', '12'], fakeIO);
    expect(result.prompt['13'].inputs.images).toEqual(['11', 0]);
    expect(result.passes['12:7']).toBeUndefined();
  });

  it('bypasses a nested subgraph from its own inputs', () => {
    const result = applyBypass(fakeWorkflow(), ['12:7'], fakeIO);
    expect(result.prompt['13'].inputs.images).toEqual(['12:3', 0]);
    expect(result.prompt['12:3']).toBeDefined();
  });

  it('ignores keys that match nothing in the prompt', () => {
    const prompt = fakeWorkflow();
    expect(applyBypass(prompt, ['99', '44'], fakeIO).prompt).toBe(prompt);
  });

  it('cuts the link when the bypassed class has no known schema', () => {
    const result = applyBypass(fakeWorkflow(), ['5'], (node) =>
      node.class_type === 'LoraLoaderModelOnly' ? undefined : fakeIO(node),
    );
    expect(result.dropped).toMatchObject([{ consumer: '10', input: 'model', bypass: '5', type: '*' }]);
  });

  it('survives a cycle between bypassed nodes', () => {
    const prompt: Workflow = {
      '1': { id: '1', class_type: 'LoraLoaderModelOnly', inputs: { model: ['2', 0] }, _meta: undefined },
      '2': { id: '2', class_type: 'LoraLoaderModelOnly', inputs: { model: ['1', 0] }, _meta: undefined },
      '3': { id: '3', class_type: 'KSampler', inputs: { model: ['1', 0] }, _meta: undefined },
    };
    expect(applyBypass(prompt, ['1', '2'], fakeIO).dropped).toHaveLength(1);
  });
});

describe('previewBypass', () => {
  it('says what bypassing one more node would pass through and break', () => {
    const prompt = fakeWorkflow();
    expect(previewBypass(prompt, ['4'], '5', fakeIO)).toEqual({
      passes: [{ type: 'MODEL', from: ['1', 0] }],
      dropped: [],
      inputs: [{ type: 'MODEL', from: ['4', 0] }],
    });
    const broken = previewBypass(prompt, [], '6', fakeIO);
    expect(broken.dropped).toHaveLength(1);
    expect(broken.inputs).toEqual([{ type: 'CLIP', from: ['2', 0] }]);
  });

  it('lists a subgraph’s inputs as the links entering it', () => {
    expect(bypassInputs(fakeWorkflow(), '12', fakeIO)).toEqual([{ type: 'IMAGE', from: ['11', 0] }]);
  });
});
