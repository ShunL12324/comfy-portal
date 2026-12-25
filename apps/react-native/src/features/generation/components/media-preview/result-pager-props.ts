import type { ReactElement } from 'react';

export interface ResultPagerProps {
  resultsKey: string;
  index: number;
  /** A change of foreground while travelling does not commit a new destination. */
  onPreview?: (index: number) => void;
  onSelect: (index: number) => void;
  onInteract?: () => void;
  snap: boolean;
  automatic?: boolean;
  currentImage?: string;
  nextImage?: string;
  children: ReactElement[];
}
