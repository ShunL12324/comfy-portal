export const DOCS_ORIGIN = 'https://shunl12324.github.io/comfy-portal';

export function docsPageUrl(path: string): string {
  return `${DOCS_ORIGIN}/${path.replace(/^\/+/, '')}`;
}

export type GuideTopic = 'local' | 'remote' | 'runpod';

/** The two published RunPod guides have different headings for connecting an existing machine. */
export function connectionGuidePath(topic: GuideTopic, locale: string): string {
  const chinese = /^zh(?:[-_]|$)/i.test(locale);
  const base = chinese ? 'zh/guide/' : 'guide/';
  if (topic === 'runpod') {
    const section = chinese ? '_4-配置-comfy-portal' : '_3-connect-to-the-server';
    return base + 'remote-server-runpod#' + encodeURIComponent(section);
  }
  return base + topic + '-server';
}
