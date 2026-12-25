import { tidyMarkdown } from '@/features/ai-assistant/markdown';

test('a table right under its sentence gets the blank line it needs', () => {
  expect(tidyMarkdown('Offers:\n| GPU | Price |\n|---|---:|\n| 4090 | $0.34 |')).toBe(
    'Offers:\n\n| GPU | Price |\n|---|---:|\n| 4090 | $0.34 |',
  );
});

test('everything else is left as it is', () => {
  const table = 'Offers:\n\n| GPU | Price |\n|---|---|\n| 4090 | $0.34 |';
  expect(tidyMarkdown(table)).toBe(table);
  const fenced = '```\nls\n| a | b |\n|---|---|\n```';
  expect(tidyMarkdown(fenced)).toBe(fenced);
  expect(tidyMarkdown('a | b, not a table')).toBe('a | b, not a table');
});
