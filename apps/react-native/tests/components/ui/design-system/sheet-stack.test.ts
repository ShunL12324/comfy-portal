import {
  enterSheetStack,
  isSheetCovered,
  leaveSheetStack,
  resetSheetStack,
  sheetStackDepth,
} from '@/components/ui/design-system/sheet-stack';

describe('sheet stack (one scrim, parent hidden)', () => {
  beforeEach(() => resetSheetStack());

  it('covers a sheet only while a newer one lies over it', () => {
    enterSheetStack('edit-server');
    expect(isSheetCovered('edit-server')).toBe(false);
    enterSheetStack('remove-confirm');
    expect(isSheetCovered('edit-server')).toBe(true);
    expect(isSheetCovered('remove-confirm')).toBe(false);
    // Cancel on the confirm: the parent shows again, with its edits.
    leaveSheetStack('remove-confirm');
    expect(isSheetCovered('edit-server')).toBe(false);
  });

  it('keeps a sheet in its place when it presents again (a snap to another detent)', () => {
    enterSheetStack('parameters');
    enterSheetStack('picker');
    enterSheetStack('parameters');
    expect(isSheetCovered('parameters')).toBe(true);
    expect(sheetStackDepth()).toBe(2);
  });

  it('is not covered when it is not open', () => {
    enterSheetStack('queue');
    expect(isSheetCovered('closed-sheet')).toBe(false);
    leaveSheetStack('closed-sheet');
    expect(sheetStackDepth()).toBe(1);
  });

  it('uncovers every sheet below one that closes from the middle', () => {
    enterSheetStack('a');
    enterSheetStack('b');
    enterSheetStack('c');
    leaveSheetStack('b');
    expect(isSheetCovered('a')).toBe(true);
    leaveSheetStack('c');
    expect(isSheetCovered('a')).toBe(false);
    expect(sheetStackDepth()).toBe(1);
  });
});
