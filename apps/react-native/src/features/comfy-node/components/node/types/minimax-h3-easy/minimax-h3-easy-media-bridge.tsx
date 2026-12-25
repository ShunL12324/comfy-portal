import { NumberInput } from '@/components/self-ui/number-input';
import { Copy } from '@/components/ui/design-system/primitives';
import { useUpdateInput } from '@/features/comfy-node/components/node/common/node-form';
import { Node } from '@/features/workflow/types';
import BaseNode from '../../common/base-node';
import SubItem from '../../common/sub-item';
import { MAX_AUDIOS, MAX_IMAGES, MAX_VIDEOS } from './constants';

interface MiniMaxH3EasyMediaBridgeProps {
  node: Node;
  serverId: string;
  workflowId: string;
}

/**
 * Declares how many media sockets the bridge exposes. The sockets themselves
 * are links, so only the counts are adjustable here.
 */
export default function MiniMaxH3EasyMediaBridge({ node, workflowId }: MiniMaxH3EasyMediaBridgeProps) {
  const updateNodeInput = useUpdateInput();

  const counts: { key: string; title: string; max: number }[] = [
    { key: 'image_count', title: 'Images', max: MAX_IMAGES },
    { key: 'video_count', title: 'Videos', max: MAX_VIDEOS },
    { key: 'audio_count', title: 'Audio clips', max: MAX_AUDIOS },
  ];

  const labels = counts.flatMap(({ key, title }) => {
    const value = node.inputs[key];
    if (typeof value !== 'number' || value === 0) return [];
    const singular = title.toLowerCase().slice(0, -1);
    return [`${value} ${singular}${value === 1 ? '' : 's'}`];
  });
  return (
    <BaseNode node={node}>
      {counts.map(({ key, title, max }) => (
        <SubItem key={key} title={title} node={node} dependencies={[key]} inline>
          <NumberInput
            layout="inline"
            value={node.inputs[key]}
            onChange={(value) => updateNodeInput(workflowId, node.id, key, Number(value))}
            minValue={0}
            maxValue={max}
            step={1}
            decimalPlaces={0}
          />
        </SubItem>
      ))}
      <Copy size="metadata" muted>
        {labels.length ? labels.join(' · ') + '. Connect sources in the desktop editor.' : 'No media sources.'}
      </Copy>
    </BaseNode>
  );
}
