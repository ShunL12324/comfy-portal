import { createNodeForm } from '@/features/comfy-node/components/node/common/node-form';
jest.mock('@/features/workflow/stores/workflow-store', () => ({}));

const original = {
  id: '5',
  class_type: 'Custom',
  _meta: undefined,
  inputs: { seed: 0, noise_seed: 6, color: 17, x: 5, y: 20 },
};
function setup() {
  const form = createNodeForm('w', original);
  const saved = jest.fn(),
    write = jest.fn(),
    notified = jest.fn();
  const unsubscribe = form.subscribe(notified);
  return { form, saved, write, notified, unsubscribe };
}
test('a pair is one notification, and a late field cannot write into a committed form', () => {
  const { form, notified, unsubscribe, write } = setup();
  const batch = [
    { nodeId: '5', inputKey: 'x', value: 20 },
    { nodeId: '5', inputKey: 'y', value: 5 },
  ];
  form.updateNodeInputs('other', batch);
  form.updateNodeInputs('w', [...batch, { ...batch[0], nodeId: '4' }]);
  expect(form.dirty()).toBe(false);
  form.updateNodeInputs('w', batch);
  expect(original.inputs.x).toBe(5);
  expect(form.read().node.inputs.x).toBe(20);
  expect(notified).toHaveBeenCalledTimes(1);
  unsubscribe();
  expect(form.apply(original, write)).toBe(true);
  form.updateNodeInput('w', '5', 'x', 88);
  expect(form.read().node.inputs.x).toBe(20);
  expect(form.apply(original, write)).toBe(false);
  expect(write).toHaveBeenCalledTimes(1);
  expect(write).toHaveBeenCalledWith('w', batch);
});
test('an invalid colour or changed origin prevents both writes and side effects', () => {
  const { form, write, saved } = setup();
  const stage = () => form.stage('quick', true, { current: () => true, save: saved });
  stage();
  form.invalidate('color', '#4');
  form.updateNodeInput('w', '5', 'x', 3);
  expect(form.dirty()).toBe(true);
  expect(form.apply(original, write)).toBe(false);
  form.invalidate('color');
  expect(form.apply({ ...original }, write)).toBe(false);
  form.stage('quick', true, { current: () => false, save: saved });
  expect(form.apply(original, write)).toBe(false);
  expect(write).not.toHaveBeenCalled();
  expect(saved).not.toHaveBeenCalled();
  stage();
  expect(form.apply(original, write)).toBe(true);
  expect(saved).toHaveBeenCalledTimes(1);
});
test('seed modes apply separately from their draft numbers and preserve fixed zero', () => {
  const { form, saved, write } = setup();
  form.updateNodeInput('w', '5', 'noise_seed', 0);
  form.updateNodeInput('w', '5', 'seed', 9);
  form.stage('seed', true, { current: () => true, save: saved });
  form.stage('noise_seed', false, { current: () => true, save: saved });
  expect(form.apply(original, write)).toBe(true);
  expect(write).toHaveBeenCalledWith('w', [{ nodeId: '5', inputKey: 'noise_seed', value: 0 }]);
  expect(saved).toHaveBeenCalledTimes(2);
});

test('an unfinished transfer prevents Apply and an old cancellation never detaches a replacement', () => {
  const { form, write } = setup();
  const first = form.beginTransfer();
  const second = form.beginTransfer();
  first();
  first();
  expect(form.dirty()).toBe(true);
  expect(form.valid()).toBe(false);
  expect(form.apply(original, write)).toBe(false);
  expect(write).not.toHaveBeenCalled();
  second();
  expect(form.dirty()).toBe(false);
  expect(form.valid()).toBe(true);
});
