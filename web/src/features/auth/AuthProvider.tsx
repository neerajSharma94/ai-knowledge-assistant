import { useQueryClient } from "@tanstack/react-query";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { api, refreshAccessToken, setAccessToken } from "../../api/client";

type Status = "loading" | "authenticated" | "anonymous";

interface AuthApi {
  status: Status;
  login: (email: string, password: string) => Promise<void>;
  register: (input: { email: string; name: string; password: string; workspace_name?: string }) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthApi | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>("loading");
  const queryClient = useQueryClient();

  useEffect(() => {
    let cancelled = false;
    refreshAccessToken().then((ok) => {
      if (!cancelled) setStatus(ok ? "authenticated" : "anonymous");
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    const res = await api<{ access_token: string }>("/api/auth/login", { method: "POST", json: { email, password } });
    setAccessToken(res.access_token);
    setStatus("authenticated");
  }, []);

  const register = useCallback(
    async (input: { email: string; name: string; password: string; workspace_name?: string }) => {
      const res = await api<{ access_token: string }>("/api/auth/register", { method: "POST", json: input });
      setAccessToken(res.access_token);
      setStatus("authenticated");
    },
    [],
  );

  const logout = useCallback(async () => {
    try {
      await api("/api/auth/logout", { method: "POST" });
    } finally {
      setAccessToken(null);
      queryClient.clear();
      setStatus("anonymous");
    }
  }, [queryClient]);

  const value = useMemo(() => ({ status, login, register, logout }), [status, login, register, logout]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAuth(): AuthApi {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
