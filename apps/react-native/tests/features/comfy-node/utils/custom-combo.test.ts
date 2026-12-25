import { customComboChoice, customComboOptions } from '@/features/comfy-node/utils/custom-combo';

describe('customComboOptions', () => {
  it('lists the option widgets in order, without empty ones', () => {
    expect(
      customComboOptions({ choice: 'b', option10: 'j', option2: 'b', option1: 'a', option3: '', option4: ['1', 0] }),
    ).toEqual(['a', 'b', 'j']);
  });

  it('is empty when the workflow carries no options', () => {
    expect(customComboOptions({ choice: 'x' })).toEqual([]);
  });
});

describe('customComboChoice', () => {
  it('moves INDEX with the choice when the workflow has one', () => {
    const inputs = { choice: 'a', option1: 'a', option2: 'b', index: 0 };
    expect(customComboChoice(inputs, 'b')).toEqual({ choice: 'b', index: 1 });
  });

  it('writes only the choice otherwise', () => {
    expect(customComboChoice({ choice: 'a', option1: 'a' }, 'a')).toEqual({ choice: 'a' });
    expect(customComboChoice({ choice: 'a', option1: 'a', index: 0 }, 'typed')).toEqual({ choice: 'typed' });
  });
});
