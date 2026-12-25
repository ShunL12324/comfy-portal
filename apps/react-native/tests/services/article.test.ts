import { readFileSync } from 'node:fs';
import { articleText, articleLink, articlePath } from '@/services/article';
import { docsPageUrl } from '@/utils/docs-url';

test.each(['privacy', 'terms'] as const)('uses the published %s in both languages without the site header', (topic) => {
  for (const locale of ['en', 'zh'] as const) {
    const article = articleText(readFileSync('../../docs/' + articlePath(topic, locale) + '.md', 'utf8'));
    expect(article).not.toMatch(/^(?:---|# )/);
    expect(article).toContain('Comfy Portal');
    expect(article.length).toBeGreaterThan(600);
  }
});
test('bundled instructions use Add connection, with installation links and no embedded controls', () => {
  for (const name of ['local', 'remote', 'runpod'])
    for (const suffix of ['', '-zh']) {
      const body = articleText(readFileSync('assets/guide/' + name + suffix + '.md', 'utf8'));
      expect(body).toContain('Add connection');
      expect(body).toContain('Host');
      expect(body).not.toContain('data-do');
      expect(body).not.toContain('<button');
    }
});
test('restricts opened links and rejects empty documents', () => {
  expect(articleLink('/zh/privacy')).toBe(docsPageUrl('zh/privacy'));
  expect(articleLink('https://sentry.io')).toBe('https://sentry.io');
  for (const invalid of ['file:///abc', 'other-app://', '//unsafe.com', 'javascript:alert(1)'])
    expect(articleLink(invalid)).toBeNull();
  expect(() => articleText('---\r\ntitle: X\r\n---\r\n# X\r\n')).toThrow('Empty article');
});
