import { ServerOptionSelector, type ServerOptionProps } from '../server-option-selector';
import { SAMPLER_OPTIONS } from './constants';

export function SamplerSelector(props: ServerOptionProps) {
  return <ServerOptionSelector {...props} title="Sampler" searchNoun="samplers" fallback={SAMPLER_OPTIONS} />;
}
