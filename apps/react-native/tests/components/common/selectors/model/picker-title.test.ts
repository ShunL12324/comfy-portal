import { modelPickerTitle } from '@/components/common/selectors/model/picker-title';

test('a model picker is titled by the value chosen, singular', () => {
  expect(modelPickerTitle('checkpoints')).toBe('Checkpoint');
  expect(modelPickerTitle(['loras', 'checkpoints'])).toBe('LoRA');
  expect(modelPickerTitle('vae')).toBe('VAE');
  expect(modelPickerTitle('style_models')).toBe('Style model');
  expect(modelPickerTitle(undefined)).toBe('Model');
});
