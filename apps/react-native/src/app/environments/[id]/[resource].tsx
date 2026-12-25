import { useLocalSearchParams } from 'expo-router';
import { EnvironmentPage, type ResourceLink } from '@/features/cloud/components/environment-page';

/** Workflow dependencies open the same list, scoped to the linked resource. */
export default function EnvironmentResources() {
  const params = useLocalSearchParams<{ id: string } & ResourceLink>();
  return <EnvironmentPage id={params.id} link={params} />;
}
