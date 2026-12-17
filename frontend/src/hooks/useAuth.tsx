'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

import * as api from '@/lib/api';

interface AuthState {
  user: api.AuthUser | null;
  /** True until the stored token has been checked against the API. */
  isLoading: boolean;
  signIn: (email: string, password: string) => Promise<void>;
  signUp: (input: { email: string; password: string; displayName: string }) => Promise<void>;
  signOut: () => void;
  setLocale: (locale: string) => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<api.AuthUser | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  // StrictMode mounts effects twice in development; only resolve the session once.
  const resolvedRef = useRef(false);

  useEffect(() => {
    if (resolvedRef.current) {
      return;
    }
    resolvedRef.current = true;

    void (async () => {
      try {
        setUser(await api.fetchCurrentUser());
      } catch {
        // The API being unreachable is not a sign-in failure; stay signed out
        // and let the page's own connection banner explain.
        setUser(null);
      } finally {
        setIsLoading(false);
      }
    })();
  }, []);

  const signIn = useCallback(async (email: string, password: string) => {
    setUser(await api.login(email, password));
  }, []);

  const signUp = useCallback(
    async (input: { email: string; password: string; displayName: string }) => {
      setUser(await api.register(input));
    },
    [],
  );

  const signOut = useCallback(() => {
    // Signing out ends location sharing too: afterwards there would be no
    // control left on screen to stop it. Sent before the token is dropped.
    void api.stopSharing().catch(() => undefined);
    api.logout();
    setUser(null);
  }, []);

  const setLocale = useCallback(
    async (locale: string) => {
      if (!user) {
        return;
      }
      setUser(await api.saveLocale(locale));
    },
    [user],
  );

  const value = useMemo<AuthState>(
    () => ({ user, isLoading, signIn, signUp, signOut, setLocale }),
    [user, isLoading, signIn, signUp, signOut, setLocale],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used inside an AuthProvider');
  }
  return context;
}
