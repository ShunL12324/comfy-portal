import { Sheet, SheetActions } from '@/components/ui/design-system/overlays';
import { Action, Copy } from '@/components/ui/design-system/primitives';
import { designTokens as t } from '@/constants/design-tokens';
import type { Workflow } from '@/features/workflow/types';
import type { RunPromptCheck } from '@/features/workflow/utils/run-prompt';
import { parameterLabel } from '@/features/comfy-node/utils/schema-inputs';
import { View } from 'react-native';
import { useNodeDisplayModel } from './node-display-provider';

export interface BypassQuestion {
  title: string;
  keys: string[];
  result: RunPromptCheck;
  workflow: Workflow;
  commit: () => void;
  open: boolean;
}

export function describeBypass({ keys, result }: BypassQuestion, label: (id: string) => string) {
  const affected = [
    ...new Set(
      result.dropped
        .filter((link) => keys.includes(link.bypass))
        .map(
          (link) => label(link.consumer) + ' needs ' + parameterLabel(link.input) + ' from ' + label(link.bypass) + '.',
        ),
    ),
  ];
  if (affected.length)
    return [
      ...affected.slice(0, 2),
      affected.length > 2 ? 'Other inputs are affected too.' : '',
      result.blocking.length ? 'Generation will pause until you fix the input.' : '',
    ]
      .filter(Boolean)
      .join(' ');
  if (result.noOutputs) return 'Every output would be bypassed. Enable one before generating.';
  const names = [
    ...new Set(
      keys.flatMap((key) => result.passes[key]?.flatMap((link) => (link.from ? [label(link.from[0])] : [])) ?? []),
    ),
  ];
  return (
    (names.length ? 'Use ' + names.slice(0, 2).join(' and ') + ' directly. ' : '') + 'Your settings will stay here.'
  );
}

export function BypassConfirmSheet({
  open,
  target,
  onClose,
}: {
  open: boolean;
  target: BypassQuestion | null;
  onClose: () => void;
}) {
  const model = useNodeDisplayModel();
  if (!target) return null;
  const blocked = target.result.noOutputs || !!target.result.blocking.length;
  return (
    <Sheet open={open} onClose={onClose} title={'Bypass ' + target.title + '?'} stackBehavior="push">
      <Copy muted>{describeBypass(target, model.titleOf)}</Copy>
      <View style={{ paddingTop: t.layout.section }}>
        <SheetActions confirmation onCancel={onClose}>
          <Action
            testID="run-confirm-bypass"
            kind="primary"
            fill
            onPress={() => {
              if (open && target.workflow === model.workflow) target.commit();
              onClose();
            }}
          >
            {blocked ? 'Bypass anyway' : 'Bypass'}
          </Action>
        </SheetActions>
      </View>
    </Sheet>
  );
}
