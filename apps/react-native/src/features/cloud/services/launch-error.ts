import { RunPodError } from '@/services/runpod';
import { VastError } from '@/services/vast';

/** Account verification is the sole remaining use of provider-specific errors in Keys & tokens. */
export function isKeyRejected(error: unknown): boolean {
  if (error instanceof VastError) return error.status === 401 || error.status === 403 || error.status === 404;
  if (error instanceof RunPodError) return error.status === 401 || error.status === 403;
  return false;
}
