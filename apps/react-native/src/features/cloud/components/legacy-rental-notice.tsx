import { useEffect, useState } from 'react';
import { Linking } from 'react-native';
import { Sheet, SheetActions } from '@/components/ui/design-system/overlays';
import { Notice } from '@/components/ui/design-system/notice';
import { Action, Copy, StateIcon } from '@/components/ui/design-system/primitives';
import { ItemRow } from '@/components/ui/design-system/sheet-content';
import { View } from '@/components/ui/view';
import { ExternalLink } from '@/constants/icons';
import { showToast } from '@/utils/toast';
import { markRentalsReviewed, unreviewedRentals, type LegacyRentals } from '../services/legacy-rentals';

const providers = [
  { key: 'vast', label: 'Vast.ai', url: 'https://cloud.vast.ai/instances/' },
  { key: 'runpod', label: 'RunPod', url: 'https://console.runpod.io/pods' },
] as const;

/** Only on upgrades with earlier rental records. Opening a console is always an explicit action. */
export function LegacyRentalNotice() {
  const [rentals, setRentals] = useState<LegacyRentals | null>(null);
  const [closed, setClosed] = useState(false);
  const [failedUrl, setFailedUrl] = useState('');
  useEffect(() => {
    let active = true;
    void unreviewedRentals().then((result) => {
      if (active) setRentals(result);
    });
    return () => {
      active = false;
    };
  }, []);
  if (!rentals) return null;
  const later = () => setClosed(true);
  const reviewed = () => {
    setClosed(true);
    void markRentalsReviewed(rentals).catch(() =>
      showToast.error('Could not save your choice', 'This reminder may appear again.'),
    );
  };
  return (
    <Sheet open={!closed} onClose={later} title="Check your previous rentals">
      <Copy muted size="label">
        Your provider may still be charging you. Comfy Portal no longer manages rentals. Removing a connection or a key
        won’t stop charges.
      </Copy>
      {rentals.unreadable && (
        <Notice inline title="Some older records couldn’t be read. Check your accounts directly." />
      )}
      <View>
        {providers
          .filter(({ key }) => rentals[key].length || rentals.unreadable)
          .map(({ key, label, url }) => (
            <ItemRow
              key={key}
              flat
              quiet
              accessibilityRole="link"
              title={`Open ${label}`}
              meta={rentals[key]}
              metaLines={0}
              trailing={<StateIcon icon={ExternalLink} />}
              onPress={() => {
                setFailedUrl('');
                void Linking.openURL(url).catch(() => setFailedUrl(url));
              }}
            />
          ))}
      </View>
      {!!failedUrl && <Copy selectable>{`Couldn’t open the browser. Visit ${failedUrl}`}</Copy>}
      <SheetActions confirmation onCancel={later} cancelLabel="Remind me later">
        <Action fill kind="primary" testID="legacy-rentals-reviewed" onPress={reviewed}>
          I’ve checked
        </Action>
      </SheetActions>
    </Sheet>
  );
}
