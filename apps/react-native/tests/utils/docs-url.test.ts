import { connectionGuidePath, docsPageUrl } from '@/utils/docs-url';

describe('docs URLs', () => {
  it('opens the full site in the browser', () => {
    expect(docsPageUrl('/terms')).toBe('https://shunl12324.github.io/comfy-portal/terms');
  });
});

test.each([
  ['en-US', 'guide/', '_3-connect-to-the-server'],
  ['zh-Hans-CN', 'zh/guide/', '_4-配置-comfy-portal'],
  ['zh_TW', 'zh/guide/', '_4-配置-comfy-portal'],
  ['fr-FR', 'guide/', '_3-connect-to-the-server'],
])('offline and external guides use the same connection section (%s)', (locale, base, fragment) => {
  expect(connectionGuidePath('local', locale)).toBe(base + 'local-server');
  expect(connectionGuidePath('remote', locale)).toBe(base + 'remote-server');
  const path = connectionGuidePath('runpod', locale);
  const browser = new URL(docsPageUrl(path));
  expect(browser.pathname).toBe('/comfy-portal/' + base + 'remote-server-runpod');
  expect(decodeURIComponent(browser.hash.slice(1))).toBe(fragment);
  expect(browser.search).toBe('');
});
