import { createContext, useContext, type ReactNode } from "react";
import type { Me, Workspace } from "../api/types";

interface WorkspaceCtx {
  me: Me;
  workspace: Workspace;
  setWorkspaceId: (id: string) => void;
}

const Ctx = createContext<WorkspaceCtx | null>(null);
export const WORKSPACE_KEY = "footnote-workspace";

export function WorkspaceProvider({ value, children }: { value: WorkspaceCtx; children: ReactNode }) {
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useWorkspace(): WorkspaceCtx {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useWorkspace must be used inside WorkspaceProvider");
  return ctx;
}
