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
import { forgetTrips } from '@/lib/offlineTrip';

interface AuthState {
  user: api.AuthUser | null;
  /** True until the stored token has been checked against the API. */
  isLoading: boolean;
  signIn: (email: string, password: string) => Promise<void>;
  /** Sends the confirmation email; nobody is signed in until it is opened. */
  signUp: (input: {
    email: string;
    password: string;
    displayName: string;
    locale?: string;
  }) => Promise<void>;
  /** For sign-ins that finish elsewhere: Google, an email link, a reset. */
  adopt: (user: api.AuthUser) => void;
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
    async (input: { email: string; password: string; displayName: string; locale?: string }) => {
      await api.register(input);
    },
    [],
  );

  const adopt = useCallback((next: api.AuthUser) => {
    setUser(next);
  }, []);

  const signOut = useCallback(() => {
    // Signing out ends location sharing too: afterwards there would be no
    // control left on screen to stop it.
    // The trips of this account leave the phone with it.
    forgetTrips();
    void api.logout();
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
    () => ({ user, isLoading, signIn, signUp, adopt, signOut, setLocale }),
    [user, isLoading, signIn, signUp, adopt, signOut, setLocale],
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
