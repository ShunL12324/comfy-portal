import { uniqueCopyName } from '@/features/workflow/utils/copy-name';
test('imports preserve the original and create readable case-insensitive copies', () => {
  expect(uniqueCopyName('Portrait', ['portrait', 'Portrait copy'])).toBe('Portrait copy 2');
  expect(uniqueCopyName('Portrait', ['Other'])).toBe('Portrait');
});

test('the reviewed and imported name use the same copy suffix, ignoring case and surrounding whitespace', () => {
  expect(uniqueCopyName('Lighthouse', ['Portrait'])).toBe('Lighthouse');
  expect(uniqueCopyName(' Lighthouse ', [' lighthouse', 'Lighthouse copy', 'Lighthouse copy 2 '])).toBe(
    'Lighthouse copy 3',
  );
  expect(uniqueCopyName('Lighthouse (3)', ['Lighthouse (3)', 'LIGHTHOUSE (4)'])).toBe('Lighthouse (3) copy');
  const huge = 'Lighthouse (' + '9'.repeat(50) + ')';
  expect(uniqueCopyName(huge, [huge])).toBe(huge + ' copy');
});
