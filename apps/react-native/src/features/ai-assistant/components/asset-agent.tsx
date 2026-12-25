import { AgentPage } from '@/features/ai-assistant/components/agent-page';

export interface AssetAgentProps {
  assetId: string;
  onClose: () => void;
  onOpenSettings: () => void;
  onOpenDraft: (assetId: string) => void;
}

/** Hosted inside the viewer's native window. The viewer dispatches navigation only after it closes. */
export function AssetAgent({ assetId, ...actions }: AssetAgentProps) {
  return <AgentPage key={assetId} origin={`asset:${assetId}`} {...actions} />;
}
