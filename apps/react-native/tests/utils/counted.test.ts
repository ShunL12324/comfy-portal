import { counted } from '@/utils/counted';

describe('counted', () => {
  it('picks the singular for exactly one', () => {
    expect(counted(1, 'model', 'models')).toEqual({ count: 1, label: 'model', text: '1 model' });
    expect(counted(0, 'model', 'models')).toEqual({ count: 0, label: 'models', text: '0 models' });
    expect(counted(2, 'model', 'models')).toEqual({ count: 2, label: 'models', text: '2 models' });
  });
});
