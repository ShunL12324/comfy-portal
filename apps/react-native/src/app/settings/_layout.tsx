import { useMotionReduced } from '@/components/ui/design-system/use-motion-reduced';
import { Stack } from 'expo-router';

/**
 * Settings sits in the same native window as Studio. Keep the root sheet and
 * toast hosts so a connection or environment opened from here can take focus.
 */
export default function SettingsLayout() {
  const reduced = useMotionReduced();
  return <Stack screenOptions={{ headerShown: false, animation: reduced ? 'none' : 'default' }} />;
}
