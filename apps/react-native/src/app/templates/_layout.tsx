import { Stack } from 'expo-router';

/** Its page runs under the status bar, behind its floating bar (`FloatingBarPage`). */
export default function TemplatesLayout() {
  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: 'transparent' },
      }}
    />
  );
}
