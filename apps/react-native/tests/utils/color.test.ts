import { withOpacity } from '@/utils/color';

describe('withOpacity', () => {
  it('turns a token colour into rgba at the given opacity', () => {
    expect(withOpacity('#000000', 0.35)).toBe('rgba(0, 0, 0, 0.35)');
    expect(withOpacity('#ff7a2f', 1)).toBe('rgba(255, 122, 47, 1)');
  });
});
