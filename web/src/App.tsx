import { lazy, Suspense, useCallback, useMemo, useState, type ReactNode } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router";
import { useMe } from "./api/queries";
import { AppShell } from "./components/AppShell";
import { Spinner } from "./components/ui";
import { useAuth } from "./features/auth/AuthProvider";
import { LoginPage, RegisterPage } from "./features/auth/AuthPages";
import { ChatPage } from "./features/chat/ChatPage";
import { DocumentsPage } from "./features/documents/DocumentsPage";
import { MembersPage } from "./features/members/MembersPage";
import { SharePage } from "./features/share/SharePage";
import { WORKSPACE_KEY, WorkspaceProvider, useWorkspace } from "./lib/workspace";

const UsagePage = lazy(() => import("./features/usage/UsagePage"));

function FullPageSpinner() {
  return (
    <div className="flex h-dvh items-center justify-center">
      <Spinner className="h-5 w-5" />
    </div>
  );
}

function RequireAuth({ children }: { children: ReactNode }) {
  const { status } = useAuth();
  const location = useLocation();
  if (status === "loading") return <FullPageSpinner />;
  if (status === "anonymous") return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  return <>{children}</>;
}

function WorkspaceGate({ children }: { children: ReactNode }) {
  const me = useMe();
  const [selected, setSelected] = useState<string | null>(() => localStorage.getItem(WORKSPACE_KEY));
  const setWorkspaceId = useCallback((id: string) => {
    localStorage.setItem(WORKSPACE_KEY, id);
    setSelected(id);
  }, []);
  const value = useMemo(() => {
    if (!me.data || me.data.workspaces.length === 0) return null;
    const workspace = me.data.workspaces.find((w) => w.id === selected) ?? me.data.workspaces[0]!;
    return { me: me.data, workspace, setWorkspaceId };
  }, [me.data, selected, setWorkspaceId]);

  if (me.isLoading) return <FullPageSpinner />;
  if (!value) {
    return (
      <div className="flex h-dvh items-center justify-center text-sm text-zinc-500">
        {me.error ? "Could not load your account." : "You are not a member of any workspace."}
      </div>
    );
  }
  // Re-key on workspace so per-workspace UI state resets cleanly when switching.
  return (
    <WorkspaceProvider value={value}>
      <div key={value.workspace.id} className="contents">
        {children}
      </div>
    </WorkspaceProvider>
  );
}

function OwnerOnly({ children }: { children: ReactNode }) {
  const { workspace } = useWorkspace();
  if (workspace.role !== "owner") return <Navigate to="/chat" replace />;
  return <>{children}</>;
}

function GuestOnly({ children }: { children: ReactNode }) {
  const { status } = useAuth();
  if (status === "loading") return <FullPageSpinner />;
  if (status === "authenticated") return <Navigate to="/chat" replace />;
  return <>{children}</>;
}

export function App() {
  return (
    <Routes>
      <Route path="/login" element={<GuestOnly><LoginPage /></GuestOnly>} />
      <Route path="/register" element={<GuestOnly><RegisterPage /></GuestOnly>} />
      <Route path="/share/:token" element={<SharePage />} />
      <Route
        element={
          <RequireAuth>
            <WorkspaceGate>
              <AppShell />
            </WorkspaceGate>
          </RequireAuth>
        }
      >
        <Route path="/chat/:conversationId?" element={<ChatPage />} />
        <Route path="/documents" element={<DocumentsPage />} />
        <Route path="/members" element={<MembersPage />} />
        <Route
          path="/usage"
          element={
            <OwnerOnly>
              <Suspense fallback={<FullPageSpinner />}>
                <UsagePage />
              </Suspense>
            </OwnerOnly>
          }
        />
        <Route path="*" element={<Navigate to="/chat" replace />} />
      </Route>
    </Routes>
  );
}
