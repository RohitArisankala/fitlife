import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { View } from 'react-native';
import { theme } from '@gym/shared';
import { api, setApiToken, setUnauthorizedHandler } from './api';
import { secureStorage } from './storage';

export type AppKind = 'member' | 'trainer';

interface AuthState {
  ready: boolean;
  token: string | null;
  requestCode(identifier: string): Promise<{ devCode?: string }>;
  verifyCode(identifier: string, code: string): Promise<void>;
  signOut(): Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ app, children }: { app: AppKind; children: React.ReactNode }) {
  const key = `gym.${app}.token`;
  const [token, setToken] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  const signOut = useCallback(async () => {
    await secureStorage.remove(key);
    setApiToken(null);
    setToken(null);
  }, [key]);

  useEffect(() => {
    secureStorage.get(key).then((t) => {
      setApiToken(t);
      setToken(t);
      setReady(true);
    });
    setUnauthorizedHandler(() => void signOut());
    return () => setUnauthorizedHandler(null);
  }, [key, signOut]);

  const value = useMemo<AuthState>(
    () => ({
      ready,
      token,
      requestCode: (identifier) => api('/auth/otp/request', { body: { identifier } }),
      async verifyCode(identifier, code) {
        const r = await api<{ token: string }>('/auth/otp/verify', { body: { identifier, code, app } });
        await secureStorage.set(key, r.token);
        setApiToken(r.token);
        setToken(r.token);
      },
      signOut,
    }),
    [ready, token, app, key, signOut],
  );

  // Hold the app until the saved session is restored, so deep-linked screens never fetch unauthenticated.
  if (!ready) return <View style={{ flex: 1, backgroundColor: theme.colors.canvas }} />;
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
