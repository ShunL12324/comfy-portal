import { designColors } from '@/constants/design-tokens';
import { useMotionReduced } from '@/components/ui/design-system/use-motion-reduced';
import { useResolvedTheme } from '@/store/theme';
import { Stack } from 'expo-router';

export default function WorkflowsLayout() {
  const reduced = useMotionReduced();
  const c = designColors[useResolvedTheme()];

  return (
    <Stack
      screenOptions={{
        headerShown: false,
        animation: reduced ? 'none' : 'slide_from_right',
        contentStyle: {
          backgroundColor: c.paper,
        },
      }}
    >
      <Stack.Screen
        name="run/[workflowId]"
        options={({ route }) => ({
          animation: reduced || (route.params && 'reuseAssetId' in route.params) ? 'none' : undefined,
        })}
      />
      <Stack.Screen name="run/history" />
    </Stack>
  );
}
