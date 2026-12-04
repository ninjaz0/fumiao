import { createContext } from "react";

/**
 * The canvas Modal's shared dismissal (useDialogExit): a Cancel or Done
 * button inside it leaves the way X and Escape do, with the shared exit.
 */
export const DismissModal = createContext<(() => void) | null>(null);
