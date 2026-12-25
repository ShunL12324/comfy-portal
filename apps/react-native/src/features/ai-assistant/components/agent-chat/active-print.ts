import { createContext } from 'react';

/** Only saved-result conversations own a snapshot, separate from the live Run scope. */
export const ActivePrint = createContext<string | undefined>(undefined);
