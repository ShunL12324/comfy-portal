import AsyncStorage from '@react-native-async-storage/async-storage';
import type { CloudProvider } from '../types';

const ACKNOWLEDGED = 'cp-legacy-rentals-reviewed-v1';
const sources = [
  ['servers-storage', 'servers'],
  ['gpu-provisioning', 'launches'],
  ['cp-launch-requests-v1', 'requests'],
] as const;

export interface LegacyRentals {
  vast: string[];
  runpod: string[];
  unreadable: boolean;
}

function identifier(value: unknown): string | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value === 'string' && value.trim()) return value.trim();
}

/**
 * Read only the identities needed to find existing rentals at the provider. Do not hydrate
 * the retired stores: that would migrate and re-save sensitive order snapshots on startup.
 * Old Vast.ai records predate the provider field and have numeric instance ids.
 */
export async function unreviewedRentals(): Promise<LegacyRentals | null> {
  const found: Record<CloudProvider, Set<string>> = { vast: new Set(), runpod: new Set() };
  let unreadable = false;
  await Promise.all(
    sources.map(async ([key, field]) => {
      try {
        const raw = await AsyncStorage.getItem(key);
        if (raw == null) return;
        const items: unknown = JSON.parse(raw)?.state?.[field];
        if (!Array.isArray(items)) {
          if (field !== 'servers') unreadable = true;
          return;
        }
        for (const item of items) {
          const record = field === 'servers' ? item?.cloud : item;
          if (!record || (field === 'requests' && record.state === 'not-created')) continue;
          const provider = record.hardware?.provider ?? record.provider ?? 'vast';
          const id = identifier(record.receipt?.instanceId ?? record.instanceId) ?? identifier(record.label);
          if (id && (provider === 'vast' || provider === 'runpod')) found[provider as CloudProvider].add(id);
          else unreadable = true;
        }
      } catch {
        // A failed read must not hide other records or imply that billing has stopped.
        if (field !== 'servers') unreadable = true;
      }
    }),
  );
  if (!unreadable && !found.vast.size && !found.runpod.size) return null;
  const rentals = { vast: [...found.vast].sort(), runpod: [...found.runpod].sort(), unreadable };
  const reviewed = await AsyncStorage.getItem(ACKNOWLEDGED).catch(() => null);
  return reviewed === JSON.stringify(rentals) ? null : rentals;
}

/** Acknowledging this reminder has no effect on the original data or on any provider account. */
export function markRentalsReviewed(rentals: LegacyRentals) {
  return AsyncStorage.setItem(ACKNOWLEDGED, JSON.stringify(rentals));
}
