import { ServerOptionSelector, type ServerOptionProps } from '../server-option-selector';
import { SCHEDULER_OPTIONS } from './constants';

export function SchedulerSelector(props: ServerOptionProps) {
  return <ServerOptionSelector {...props} title="Scheduler" searchNoun="schedulers" fallback={SCHEDULER_OPTIONS} />;
}
