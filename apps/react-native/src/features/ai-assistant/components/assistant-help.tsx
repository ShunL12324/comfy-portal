import { Sheet } from '@/components/ui/design-system/overlays';
import { Copy } from '@/components/ui/design-system/primitives';

export function AssistantHelp({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Sheet title="How it works" open={open} onClose={onClose}>
      <Copy>
        Ask from a workflow, node or saved result to share its context. Review changes before applying them. Generating
        from the workflow assistant requires your confirmation.
      </Copy>
      <Copy>
        General conversations can use tools to manage connections, files and environments. Enter keys in Settings or a
        key request, never in a message.
      </Copy>
    </Sheet>
  );
}
