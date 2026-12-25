import { isKeyRejected } from '@/features/cloud/services/launch-error';
import { RunPodError } from '@/services/runpod';
import { VastError } from '@/services/vast';

test('the key index records provider-specific refusals separately from temporary errors', () => {
  for (const status of [401, 403]) {
    expect(isKeyRejected(new RunPodError('denied', status))).toBe(true);
    expect(isKeyRejected(new VastError('denied', status))).toBe(true);
  }
  expect(isKeyRejected(new VastError('denied', 404))).toBe(true);
  expect(isKeyRejected(new RunPodError('unknown', 404))).toBe(false);
  expect(isKeyRejected(new VastError('temporary', 503))).toBe(false);
  expect(isKeyRejected(new RunPodError('temporary', 503))).toBe(false);
  expect(isKeyRejected(new Error('offline'))).toBe(false);
});
