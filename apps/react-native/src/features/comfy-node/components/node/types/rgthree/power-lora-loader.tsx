import BaseNode from '../../common/base-node';
import { NodeEditorProps } from '../../common/schema-node';
import PowerLoraRows from './power-lora-rows';

/** rgthree's Power Lora Loader: any number of LoRAs, one row each. */
export default function PowerLoraLoader(props: NodeEditorProps) {
  return (
    <BaseNode node={props.node}>
      <PowerLoraRows {...props} />
    </BaseNode>
  );
}
