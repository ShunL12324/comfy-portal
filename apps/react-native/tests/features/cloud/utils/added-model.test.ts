import { chosenModelType } from '@/features/cloud/utils/added-model';

// Regression: the host's suggested folder silently replaced the type the user picked in Add model.
describe('chosenModelType', () => {
  it('keeps the type the user picked over the host suggestion', () => {
    expect(chosenModelType({ chosen: 'checkpoints', picked: true, suggested: 'loras' })).toBe('checkpoints');
  });

  it('takes the suggestion only while the user has not picked', () => {
    expect(chosenModelType({ chosen: 'checkpoints', picked: false, suggested: 'loras' })).toBe('loras');
    expect(chosenModelType({ chosen: 'vae', picked: false })).toBe('vae');
  });
});
