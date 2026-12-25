import { uniqueCopyName } from '@/features/workflow/utils/copy-name';
import { generateUUID } from '@/utils/uuid';
import { useEnvironmentRead, useEnvironmentStore } from '../stores/environment-store';
import { environmentContentSchema } from '../utils/environment-io';
import { defineBuiltIn, type BuiltInEnvironment } from './define';
import { minimaxH3VideoTurbo } from './minimax-h3-video-turbo';
import { qwenImage21 } from './qwen-image-2-1';

export const BUILT_IN_ENVIRONMENTS: readonly BuiltInEnvironment[] = [qwenImage21, minimaxH3VideoTurbo].map(
  defineBuiltIn,
);

/** Add examples and their receipt in one write. A previously removed example stays removed. */
export async function seedBuiltInEnvironments(): Promise<void> {
  if (useEnvironmentRead.getState() !== 'ready') return;
  const { environments, seededExamples } = useEnvironmentStore.getState();
  const pending = BUILT_IN_ENVIRONMENTS.filter((example) => !seededExamples.includes(example.id));
  if (!pending.length) return;
  const names = environments.map((item) => item.name);
  const now = new Date().toISOString();
  const records = pending.map(({ id, environment }) => {
    const name = uniqueCopyName(environment.name, names);
    names.push(name);
    return {
      ...environmentContentSchema.parse(environment),
      name,
      id: generateUUID(),
      exampleId: id,
      createdAt: now,
      updatedAt: now,
    };
  });
  try {
    await useEnvironmentStore.getState().installExamples(records);
  } catch {
    // Retrying the library read also retries seeding, without losing initial ids.
    useEnvironmentRead.setState('failed');
  }
}
