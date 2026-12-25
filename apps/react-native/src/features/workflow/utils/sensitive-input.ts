import { hasLinkCredentials } from '@/utils/portable-link';

/** Never echo credential fields into a parameter preview or model context. */
export const sensitiveInput =
  /(?:api[_. -]?key|authorization|password|credential|secret|access[_. -]?token|auth[_. -]?token|(?:^|[_. -])token$)/i;

/** Both saved parameters and the before/after review hide the source of a signed link. */
export function isPrivateParameter(key: string, value: unknown): boolean {
  return sensitiveInput.test(key) || (typeof value === 'string' && value.includes('://') && hasLinkCredentials(value));
}
