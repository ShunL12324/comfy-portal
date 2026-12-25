import { SERVICE_KEYS, type ServiceKeyId } from '@/services/secrets/catalog';

/**
 * The agent's "key needed" signal. A `portal` command that can't run without
 * a key, or curl on its way to a service whose key isn't set, prints one line naming the keys; the chat finds it
 * in the command's output and shows a card from the app that adds the key in place. The model only reads the
 * line, and then the user's answer ("RunPod key: added" or "declined"), never a key.
 */

const MARK = 'key needed:';
const IDS = new Set<string>(SERVICE_KEYS.map((key) => key.id));

/** The line itself: `key needed: runpod` (or several, comma-separated). */
export const keyNeededLine = (ids: readonly ServiceKeyId[]) =>
  `${MARK} ${ids.join(', ')}. The app shows the user a card to add it; wait for their answer.`;

/** Every key the output asks for, in order, without repeats. */
export function keysNeeded(output: string): ServiceKeyId[] {
  const found: ServiceKeyId[] = [];
  for (const match of output.matchAll(/key needed: ([a-z, ]+)/g))
    for (const id of match[1].split(',').map((part) => part.trim()))
      if (IDS.has(id) && !found.includes(id as ServiceKeyId)) found.push(id as ServiceKeyId);
  return found;
}

/** What the model is told once the user has answered the card. */
export const keyAnswer = (service: string, added: boolean) => `${service} key: ${added ? 'added' : 'declined'}`;
