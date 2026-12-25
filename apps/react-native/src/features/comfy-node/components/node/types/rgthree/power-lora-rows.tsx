import { ModelSelector } from '@/components/common/selectors/model';
import { Action, Copy } from '@/components/ui/design-system/primitives';
import { Plus } from '@/constants/icons';
import { loraStrengthValue } from '@/features/comfy-node/utils/lora-strength';
import {
  PowerLoraValue,
  hasSeparateClipStrength,
  newPowerLoraValue,
  nextPowerLoraKey,
  patchPowerLoraValue,
  powerLoraEntries,
} from '@/features/comfy-node/utils/power-lora';
import { useUpdateInput } from '@/features/comfy-node/components/node/common/node-form';
import { View } from 'react-native';
import LoraRow from '../../common/lora-row';
import { NodeEditorProps } from '../../common/schema-node';

function AddLayer({ serverId, onAdd }: { serverId: string; onAdd: (filename: string) => void }) {
  return (
    <View style={{ alignItems: 'flex-start' }}>
      <ModelSelector
        serverId={serverId}
        classType="LoraLoader"
        inputName="lora_name"
        type="loras"
        value=""
        onChange={onAdd}
        trigger={(open) => (
          <Action kind="text" icon={Plus} onPress={open}>
            Add LoRA
          </Action>
        )}
      />
    </View>
  );
}

/**
 * The LoRA rows of rgthree's Power Lora Loader, and of the stacks that copy
 * its `lora_<n>` row objects: each toggled, picked and weighted on its own.
 * The server reads a row as a whole, so every edit writes a new row object.
 *
 * Neither node declares a LoRA input of its own, so the picker borrows core
 * `LoraLoader`'s `lora_name` list, the same `loras` folder.
 */
export default function PowerLoraRows({ node, serverId, workflowId }: NodeEditorProps) {
  const updateNodeInput = useUpdateInput();
  if (
    Array.isArray(node.inputs.layers) &&
    node.inputs.layers.every(
      (layer) =>
        typeof layer === 'object' &&
        layer !== null &&
        typeof layer.name === 'string' &&
        typeof layer.enabled === 'boolean' &&
        typeof layer.model === 'number' &&
        typeof layer.clip === 'number',
    )
  ) {
    const layers = node.inputs.layers as { name: string; enabled: boolean; model: number; clip: number }[];
    const set = (next: typeof layers) => updateNodeInput(workflowId, node.id, 'layers', next);
    return (
      <>
        {layers.map((layer, index) => {
          const change = (diff: Partial<typeof layer>) =>
            set(layers.map((current, i) => (i === index ? { ...current, ...diff } : current)));
          return (
            <LoraRow
              key={index}
              title={`LoRA ${index + 1}`}
              serverId={serverId}
              lora={layer.name}
              onLoraChange={(name) => change({ name })}
              classType="LoraLoader"
              strengthKind="model"
              strength={layer.model}
              onStrengthChange={(model) => change({ model })}
              clipStrength={layer.clip}
              onClipStrengthChange={node.class_type === 'PowerLoraLoader' ? (clip) => change({ clip }) : undefined}
              enabled={layer.enabled}
              onEnabledChange={(enabled) => change({ enabled })}
              onRemove={() => set(layers.filter((_, i) => i !== index))}
            />
          );
        })}
        <AddLayer serverId={serverId} onAdd={(name) => set([...layers, { name, enabled: true, model: 1, clip: 1 }])} />
      </>
    );
  }
  const entries = powerLoraEntries(node.inputs);

  const setRow = (key: string, value: PowerLoraValue | undefined) => updateNodeInput(workflowId, node.id, key, value);

  return (
    <>
      {entries.length === 0 ? (
        <Copy size="metadata" muted>
          No LoRAs yet
        </Copy>
      ) : null}
      {entries.map(({ key, value }, index) => {
        const separate = hasSeparateClipStrength(value);
        const patch = (next: Partial<PowerLoraValue>) => setRow(key, patchPowerLoraValue(value, next));
        const strength = loraStrengthValue(value.strength);
        return (
          <LoraRow
            key={key}
            title={`LoRA ${index + 1}`}
            serverId={serverId}
            lora={value.lora ?? 'None'}
            onLoraChange={(lora) => patch({ lora })}
            classType="LoraLoader"
            strengthKind={separate ? 'model' : 'shared'}
            strength={strength}
            onStrengthChange={(next) => patch({ strength: next })}
            clipStrength={separate ? loraStrengthValue(value.strengthTwo) : undefined}
            onClipStrengthChange={separate ? (strengthTwo) => patch({ strengthTwo }) : undefined}
            enabled={value.on === true}
            onEnabledChange={(on) => patch({ on })}
            onRemove={() => setRow(key, undefined)}
          />
        );
      })}
      <AddLayer
        serverId={serverId}
        onAdd={(lora) => setRow(nextPowerLoraKey(node.inputs), { ...newPowerLoraValue(), lora })}
      />
    </>
  );
}
