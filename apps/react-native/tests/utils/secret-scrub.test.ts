import { scrubSecrets, secretVariants } from '@/utils/secret-scrub';

const KEY = 'fake-key/0123456789+abc';
const scrub = (text: string) => scrubSecrets(text, [{ value: KEY, replacement: '[k]' }]);

test('the raw, URL-encoded and JSON-escaped forms are replaced', () => {
  expect(scrub(`a ${KEY} b`)).toBe('a [k] b');
  expect(scrub(`?key=${encodeURIComponent(KEY)}&x=1`)).toBe('?key=[k]&x=1');
  expect(scrub(JSON.stringify({ k: KEY }))).toBe('{"k":"[k]"}');
});

test('base64 is caught at every alignment, as in a Basic header', () => {
  for (const prefix of ['', ':', 'ab:', 'user:'])
    for (const encode of [btoa, (text: string) => btoa(text).replace(/\+/g, '-').replace(/\//g, '_')]) {
      const encoded = encode(`${prefix}${KEY}`);
      const scrubbed = scrub(`Authorization: Basic ${encoded}`);
      expect(scrubbed).toContain('[k]');
      // At most a couple of characters at each edge of the match survive.
      expect(scrubbed.replace('Authorization: Basic ', '').replace('[k]', '').length).toBeLessThanOrEqual(
        Math.ceil((prefix.length * 4) / 3) + 8,
      );
    }
});

test('short values are left alone: too likely to match by chance', () => {
  expect(secretVariants('1234567')).toEqual([]);
  expect(scrubSecrets('port 1234567', [{ value: '1234567', replacement: '[k]' }])).toBe('port 1234567');
});

test('variants are worked out once per value', () => {
  expect(secretVariants(KEY)).toBe(secretVariants(KEY));
  expect(scrub(`again ${KEY}`)).toBe('again [k]');
});
