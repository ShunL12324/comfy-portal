import { useKeyIndexStore } from '@/features/keys/stores/key-index-store';
import type { Subcommand } from './core';

export const accountCommands: Subcommand[] = [
  {
    path: ['credentials'],
    usage: '',
    summary: 'which keys are set in Settings (never their values)',
    max: 0,
    run: async () => {
      const { entries } = useKeyIndexStore.getState();
      return {
        vast: !!entries.vast,
        runpod: !!entries.runpod,
        civitai: !!entries.civitai,
        huggingFace: !!entries.hf,
        // A key the service refused while in use: it needs replacing before it works again.
        rejected: Object.values(entries).flatMap((entry) =>
          entry?.state === 'rejected' && entry.kind === 'service' ? [entry.id] : [],
        ),
      };
    },
  },
];
