import { createContext, useContext } from 'react';
import { designColors, type DesignColors } from '@/constants/design-tokens';
import { useResolvedTheme } from '@/store/theme';

// Inputs and surfaces share this scope. A search field on the navigation bar
// must resolve its focus ring and its text against the same local background.
const DesignContext = createContext<DesignColors | null>(null);
export const DesignColorProvider = DesignContext.Provider;

export function useDesign() {
  const provided = useContext(DesignContext);
  const mode = useResolvedTheme();
  return provided ?? designColors[mode];
}
