import { createContext, useContext, useState, useCallback } from "react";

const AuthContext = createContext(null);

/**
 * Provides authentication state (token + user) to the component tree.
 * Stage 1: structure only — actual login API call wired in Stage 2.
 */
export function AuthProvider({ children }) {
  const [token, setToken] = useState(
    () => sessionStorage.getItem("qflow_token") ?? null
  );
  const [user, setUser] = useState(() => {
    const raw = sessionStorage.getItem("qflow_user");
    try { return raw ? JSON.parse(raw) : null; } catch { return null; }
  });

  const login = useCallback((newToken, userData) => {
    sessionStorage.setItem("qflow_token", newToken);
    sessionStorage.setItem("qflow_user", JSON.stringify(userData));
    setToken(newToken);
    setUser(userData);
  }, []);

  const logout = useCallback(() => {
    sessionStorage.removeItem("qflow_token");
    sessionStorage.removeItem("qflow_user");
    setToken(null);
    setUser(null);
  }, []);

  const isAuthenticated = Boolean(token);
  const isAdmin = user?.role === "ADMIN";
  const isStaff = user?.role === "STAFF" || user?.role === "ADMIN";

  return (
    <AuthContext.Provider value={{ token, user, login, logout, isAuthenticated, isAdmin, isStaff }}>
      {children}
    </AuthContext.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside <AuthProvider>");
  return ctx;
}
