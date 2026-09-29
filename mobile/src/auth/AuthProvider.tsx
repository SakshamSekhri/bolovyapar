import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import * as Linking from 'expo-linking';
import type { Session } from '@supabase/supabase-js';
import { Platform } from 'react-native';
import { accountApi, type Account } from '../services/accountApi';
import { handleAuthUrl } from '../services/auth';
import { supabase } from '../services/supabase';

type AuthState = {
  session: Session | null;
  account: Account | null;
  loading: boolean;
  error: string | null;
  recoveryMode: boolean;
  setRecoveryMode: (value: boolean) => void;
  refreshAccount: () => void;
};

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [account, setAccount] = useState<Account | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [accountLoading, setAccountLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recoveryMode, setRecoveryMode] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    if (!supabase) {
      setAuthLoading(false);
      return;
    }
    let active = true;
    void supabase.auth.getSession().then(({ data, error: cause }) => {
      if (!active) return;
      if (cause) setError(cause.message);
      setSession(data.session);
      setAuthLoading(false);
    });
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (!active) return;
      if (event === 'PASSWORD_RECOVERY') setRecoveryMode(true);
      setSession(nextSession);
      setAuthLoading(false);
    });
    const onUrl = (url: string) => {
      if (!/[?&#](code|access_token|error_description|type)=/.test(url)) return;
      void handleAuthUrl(url).then(({ recovery }) => {
        if (active && recovery) setRecoveryMode(true);
      }).catch((cause: unknown) => {
        if (active) setError(cause instanceof Error ? cause.message : 'Could not complete sign-in');
      });
    };
    const linkSubscription = Platform.OS !== 'web' ? Linking.addEventListener('url', ({ url }) => onUrl(url)) : null;
    if (Platform.OS !== 'web') void Linking.getInitialURL().then((url) => { if (url && active) onUrl(url); });
    return () => {
      active = false;
      subscription.unsubscribe();
      linkSubscription?.remove();
    };
  }, []);

  useEffect(() => {
    if (!session) {
      setAccount(null);
      setAccountLoading(false);
      return;
    }
    let active = true;
    setAccountLoading(true);
    setError(null);
    void accountApi.me(session.access_token).then((result) => {
      if (active) setAccount(result);
    }).catch((cause: unknown) => {
      if (active) {
        setAccount(null);
        setError(cause instanceof Error ? cause.message : 'Could not load account');
      }
    }).finally(() => {
      if (active) setAccountLoading(false);
    });
    return () => { active = false; };
  }, [session?.access_token, refreshKey]);

  const value = useMemo<AuthState>(() => ({
    session, account, loading: authLoading || accountLoading, error, recoveryMode,
    setRecoveryMode, refreshAccount: () => setRefreshKey((key) => key + 1)
  }), [session, account, authLoading, accountLoading, error, recoveryMode]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const value = useContext(AuthContext);
  if (!value) throw new Error('AuthProvider is missing');
  return value;
}
