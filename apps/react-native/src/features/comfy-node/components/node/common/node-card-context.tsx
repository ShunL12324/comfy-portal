import type { Segment } from '@/features/workflow/utils/bypass-summary';
import { createContext, useContext } from 'react';
import type { View } from 'react-native';

/** What the Run list says about one card beyond its fields. */
export interface NodeCardState {
  /** Set when the card is skipped on queue. */
  bypass?: {
    /** The bypassed key: the node itself, or a subgraph it sits in. */
    key: string;
    /** The key's display name, for "Enable Subgraph 12". */
    keyTitle: string;
    own: boolean;
    line: Segment[];
    spoken: string;
    /** Its own bypass's effect as a sentence in words, once the server's types are in. */
    effect?: string;
    /** Links the bypass breaks; the tag says how many. */
    breaks: number;
  };
  /** Inputs this card lost to a bypass that has nothing to pass through. */
  broken?: { input: string; required: boolean; source: string }[];
  /** Where a search result sits: `12 › `. */
  path?: string;
  /** Its menu is open, so the card takes the ink edge. */
  held?: boolean;
}

export type NodeCardAction = 'bypass' | 'enable';

export interface NodeCardContextValue {
  state: (nodeId: string) => NodeCardState | undefined;
  /** The card's title as every node row reads it (`nodeTitle`): its own, else the server's display name. */
  titleOf?: (nodeId: string) => string;
  /** Long-press: the action menu, hung from the card. */
  openActions: (key: string, anchor: View | null) => void;
  run: (key: string, action: NodeCardAction) => void;
}

const NodeCardContext = createContext<NodeCardContextValue | null>(null);

export const NodeCardProvider = NodeCardContext.Provider;

/** Null outside the Run list, where a card is just its fields. */
export function useNodeCard() {
  return useContext(NodeCardContext);
}
