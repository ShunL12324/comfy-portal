import { Platform } from 'react-native';
import type { MetaPart, ProgressState } from '@/components/ui/design-system/sheet-content';
import { formatDay, formatUsd } from '@/utils/format';
import { spoken } from '@/utils/spoken';
import type { KeyEntry } from '../stores/key-index-store';

/**
 * How a key's state reads: a dot and a word from the status set, then the
 * facts that tell keys apart. Never the value.
 */

/** The status dot's look: Valid = ready, Rejected = danger, Untested = hollow muted, Not set = hollow boundary. */
export function keyTone(entry: KeyEntry | undefined): ProgressState {
  if (!entry) return 'offline';
  return entry.state === 'valid' ? 'ready' : entry.state === 'rejected' ? 'failed' : 'queued';
}

export function keyWord(entry: KeyEntry | undefined): string {
  if (!entry) return 'Not set';
  return entry.state === 'valid' ? 'Valid' : entry.state === 'rejected' ? 'Rejected' : 'Untested';
}

export const creditText = (credit?: number) => (credit !== undefined ? `${formatUsd(credit)} credit` : undefined);

/**
 * A row's meta after its dot and word: `$22.05 credit · ends 7f3a · today`, or what a missing key unlocks.
 * `suffix: false` leaves out "ends 7f3a": a saved key's last four is shown only on Keys & tokens and in the key
 * sheet, never in a form's key row.
 */
export function keyRowMeta(
  entry: KeyEntry | undefined,
  missing: string,
  now = new Date(),
  { suffix = true }: { suffix?: boolean } = {},
): MetaPart[] {
  if (!entry) return [missing];
  const parts: MetaPart[] = [];
  const credit = creditText(entry.credit);
  if (credit) parts.push({ value: credit });
  else if (entry.account) parts.push(entry.account);
  if (suffix && entry.lastFour) parts.push({ value: `ends ${entry.lastFour}` });
  if (entry.checkedAt) parts.push(formatDay(new Date(entry.checkedAt), now));
  return parts;
}

/** The last four, spoken one character at a time ("ends in 7 f 3 a"). */
export const spokenLastFour = (lastFour: string) => `ends in ${lastFour.split('').join(' ')}`;

/** What a key row says to a screen reader: the service, its tag, the status word, then the same meta it shows. */
export function keyRowLabel(service: string, tag: string | undefined, word: string, meta: MetaPart[]): string {
  return spoken(
    service,
    tag,
    word,
    ...meta.map((part) =>
      typeof part === 'string'
        ? part
        : 'value' in part
          ? part.value.startsWith('ends ')
            ? spokenLastFour(part.value.slice(5))
            : part.value
          : part.text,
    ),
  );
}

/** Where values are kept on this platform, for the details and the setup sheet's footnote. */
export function storedWhere(): string {
  if (Platform.OS === 'ios') return 'iOS Keychain · this device';
  if (Platform.OS === 'android') return 'Android Keystore · this device';
  return 'This browser · unencrypted';
}

/** True where there is no keychain (the web preview): keys sit in the browser's storage. */
export const keysUnencrypted = Platform.OS === 'web';
