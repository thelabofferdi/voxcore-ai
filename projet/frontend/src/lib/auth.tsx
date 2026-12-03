import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { api, getStored, setUnauthorizedHandler, store } from "./api";
import type { Session, Tenant } from "./types";

type Ctx = {
  session: Session | null;
  /** POST to /auth/signup, /auth/login or /demo/start and keep the returned session. */
  login: (path: "/auth/signup" | "/auth/login" | "/demo/start", body?: unknown) => Promise<void>;
  logout: () => void;
  updateTenant: (t: Partial<Tenant>) => void;
};
const AuthCtx = createContext<Ctx>(null as never);
export const useAuth = () => useContext(AuthCtx);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(getStored());
  const logout = useCallback(() => {
    store(null);
    setSession(null);
  }, []);
  useEffect(() => {
    setUnauthorizedHandler(logout);
  }, [logout]);
  const login = useCallback(async (path: string, body?: unknown) => {
    const s = await api<Session>(path, { method: "POST", body: body ?? {}, auth: false });
    store(s);
    setSession(s);
  }, []);
  const updateTenant = useCallback((t: Partial<Tenant>) => {
    setSession((s) => {
      if (!s) return s;
      const n = { ...s, tenant: { ...s.tenant, ...t } };
      store(n);
      return n;
    });
  }, []);
  const value = useMemo(() => ({ session, login, logout, updateTenant }), [session, login, logout, updateTenant]);
  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>;
}
