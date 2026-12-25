/**
 * A virtualised list draws one content group a row at a time: the fill on every row,
 * the group's corners only on its ends, the rule above every row but the first.
 */
import { contentGroupRow } from '@/components/ui/design-system/sheet-content-rules';
import { designColors, designTokens as t } from '@/constants/design-tokens';

const c = designColors.light;
const corner = t.radius.panel;

test('a lone row is the whole group: every corner, no rule', () => {
  expect(contentGroupRow(c, 0, 1)).toMatchObject({
    backgroundColor: c.card,
    borderTopLeftRadius: corner,
    borderTopRightRadius: corner,
    borderBottomLeftRadius: corner,
    borderBottomRightRadius: corner,
  });
  expect(contentGroupRow(c, 0, 1).borderTopWidth).toBeUndefined();
});

test('the first row takes the top corners, the last the bottom ones, the rest none', () => {
  const [first, middle, last] = [0, 1, 2].map((index) => contentGroupRow(c, index, 3));
  expect(first).toMatchObject({ borderTopLeftRadius: corner, borderBottomLeftRadius: 0 });
  expect(middle).toMatchObject({ borderTopLeftRadius: 0, borderBottomLeftRadius: 0 });
  expect(last).toMatchObject({ borderTopLeftRadius: 0, borderBottomRightRadius: corner });
});

test('rows after the first carry a one-point line rule above them, never an outline', () => {
  const row = contentGroupRow(c, 1, 3);
  expect(row).toMatchObject({ borderTopWidth: 1, borderTopColor: c.line });
  expect(row.borderWidth).toBeUndefined();
  expect(row.borderBottomWidth).toBeUndefined();
});
