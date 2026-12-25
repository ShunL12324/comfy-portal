import { blurMaterial, floatingSurfaceKind, surfaceFinish } from '@/components/ui/design-system/surface-kind';

describe('floatingSurfaceKind', () => {
  it('uses Liquid Glass on iOS where the system has it', () => {
    expect(floatingSurfaceKind('ios', true)).toBe('glass');
  });

  it('falls back to the native blur on iOS without Liquid Glass (before 26)', () => {
    expect(floatingSurfaceKind('ios', false)).toBe('blur');
  });

  it('blurs through CSS on web', () => {
    expect(floatingSurfaceKind('web', false)).toBe('blur');
  });

  it('keeps Android flat', () => {
    expect(floatingSurfaceKind('android', false)).toBe('flat');
    expect(floatingSurfaceKind('android', true)).toBe('flat');
  });
});

describe('surfaceFinish', () => {
  it('turns the blur into a solid under Reduce Transparency', () => {
    expect(surfaceFinish('blur', false)).toBe('blur');
    expect(surfaceFinish('blur', true)).toBe('solid');
  });

  it('keeps the glass shape opaque under Reduce Transparency and leaves flat controls alone', () => {
    expect(surfaceFinish('glass', true)).toBe('solid');
    expect(surfaceFinish('glass', false)).toBe('glass');
    expect(surfaceFinish('flat', true)).toBe('flat');
  });
});

describe('blurMaterial', () => {
  it('picks the bar material in the surface scheme', () => {
    expect(blurMaterial('light')).toBe('systemChromeMaterialLight');
    expect(blurMaterial('dark')).toBe('systemChromeMaterialDark');
  });
});
