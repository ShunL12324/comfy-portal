import { useLocalSearchParams } from 'expo-router';
import { EnvironmentPage } from '@/features/cloud/components/environment-page';

export default function EnvironmentScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <EnvironmentPage id={id} />;
}
