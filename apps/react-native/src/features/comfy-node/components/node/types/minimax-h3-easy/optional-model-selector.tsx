import { ModelSelector } from '@/components/common/selectors/model';
import type { ComponentProps } from 'react';

/** MiniMaxH3 accepts any localised None sentinel. Preserve the one advertised by the server. */
export function OptionalModelSelector(props: ComponentProps<typeof ModelSelector>) {
  return <ModelSelector {...props} optional />;
}
