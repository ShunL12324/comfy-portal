import { NativeSegments } from '@/components/ui/design-system/native-controls';
import { Input, InputField } from '@/components/ui/input';
import { Action, Copy, useDesign } from '@/components/ui/design-system/primitives';
import { designTokens as t } from '@/constants/design-tokens';
import { useSeedRandom, seedModes } from '@/features/workflow/stores/seed-mode-store';
import { useUpdateInput, useNodeForm, usePendingNode } from '@/features/comfy-node/components/node/common/node-form';
import { Node } from '@/features/workflow/types';
import { generateRandomSeed } from '@/features/workflow/utils/random-seed';
import { MAX_SEED, seedModeKey } from '@/features/workflow/utils/seed-control';
import { Dice2 } from '@/constants/icons';
import { useNumericDraft } from '@/components/self-ui/number-input/use-numeric-draft';
import { View, useWindowDimensions } from 'react-native';
import SubItem from './sub-item';

interface SeedControlProps {
  node: Node;
  workflowId: string;
  /** Sampler nodes call it `seed`; noise nodes call it `noise_seed`. */
  inputKey: 'seed' | 'noise_seed';
  title?: string;
  /** The node's own ceiling when it is below `MAX_SEED` (rgthree's Seed stops at 2^50). */
  max?: number;
}

/**
 * Random/Fixed seed picker. Which mode a seed starts in is `SEED_INPUTS`'s; the choice lives in the seed
 * mode store, and queueing a run gives every Random seed a new value (`applyRandomSeeds`), so this card
 * needn't be mounted for it to change.
 *
 * A staged mode belongs to the same transaction as the numeric value.
 */
export default function SeedControl({ node, workflowId, inputKey, title = 'Seed', max = MAX_SEED }: SeedControlProps) {
  const updateNodeInput = useUpdateInput();
  const c = useDesign();
  const { width, fontScale } = useWindowDimensions();
  const form = useNodeForm();
  const pending = usePendingNode(form);
  const [wasRandom, saveMode] = useSeedRandom(workflowId, node.id, node.class_type, inputKey, max);

  const randomSeed = pending?.[inputKey] ?? wasRandom;
  const setRandomSeed = (next: boolean) => {
    if (!form) return saveMode(next);
    if (next === wasRandom) return form.stage(inputKey, undefined);
    const key = seedModeKey(node.id, inputKey);
    const expected = seedModes(workflowId)[key];
    form.stage(inputKey, next, { current: () => seedModes(workflowId)[key] === expected, save: () => saveMode(next) });
  };
  const current = Number(node.inputs[inputKey]);
  const seed = Number.isFinite(current) ? current : 0;
  const cap = (next: number) => Math.min(next, max, MAX_SEED);
  const applySeed = (next: number) => updateNodeInput(workflowId, node.id, inputKey, next);
  const draft = useNumericDraft({
    value: seed,
    inputKey,
    parse: (text) => (text ? cap(Number(text)) : null),
    commit: applySeed,
  });

  const handleModeChange = (value: string) => {
    const isRandom = value === 'Random';
    if (isRandom) draft.flush();
    setRandomSeed(isRandom);
    if (!isRandom && randomSeed && seed !== cap(seed)) applySeed(cap(seed));
  };

  const choiceWidth = width < t.navigation.compactWidth ? t.node.narrowControlWidth : t.node.controlWidth;
  const height = Math.max(t.height.field, t.type.body * fontScale * 1.7);
  return (
    <SubItem
      title={title}
      node={node}
      dependencies={[inputKey]}
      rightComponent={
        <View style={{ width: fontScale > 1.25 ? '100%' : choiceWidth }}>
          <NativeSegments
            strong
            label={title}
            options={['Fixed', 'Random']}
            value={randomSeed ? 'Random' : 'Fixed'}
            onChange={handleModeChange}
          />
        </View>
      }
    >
      {randomSeed ? (
        <View style={{ minHeight: height, justifyContent: 'center' }}>
          <Copy muted>A new seed for each run.</Copy>
        </View>
      ) : (
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            backgroundColor: c.well,
            borderRadius: t.radius.control,
            minHeight: height,
            paddingRight: t.layout.label,
          }}
        >
          <Input
            chrome={false}
            variant="outline"
            style={{ flex: 1, minWidth: 0, height, borderWidth: 0, backgroundColor: 'transparent' }}
          >
            <InputField
              accessibilityLabel={`${title} value`}
              placeholder="Seed"
              value={draft.text ?? String(seed)}
              onChangeText={(text) => draft.change(text.replace(/[^0-9]/g, ''))}
              onBlur={draft.flush}
              onSubmitEditing={draft.flush}
              keyboardType="numeric"
              className="font-sans tabular-nums"
              style={{ paddingHorizontal: t.layout.field, fontSize: t.type.body, color: c.ink }}
            />
          </Input>
          <Action
            kind="text"
            icon={Dice2}
            label="Randomize seed"
            onPress={() => {
              draft.cancel();
              applySeed(generateRandomSeed() % (Math.min(max, MAX_SEED) + 1));
            }}
          />
        </View>
      )}
    </SubItem>
  );
}
