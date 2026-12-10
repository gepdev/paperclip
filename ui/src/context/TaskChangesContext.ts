import { createContext } from "react";

/** Opens the task's Changes tab; null where the task page offers none. */
export const TaskChangesContext = createContext<(() => void) | null>(null);
