import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, setUnauthorizedHandler } from '../lib/api';
import { clearInventory } from './inventory';
import { erasePhoneCopy } from './phoneList';

type Status = 'loading' | 'in' | 'out';
interface AuthValue {
  status: Status;
  coverRead: boolean;
  login(user: string, password: string): Promise<void>;
  logout(): Promise<void>;
}

const Ctx = createContext<AuthValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>('loading');
  const [coverRead, setCoverRead] = useState(false);

  useEffect(() => {
    setUnauthorizedHandler(() => { erasePhoneCopy(); setStatus('out'); });
    api<{ authenticated: boolean; coverRead?: boolean }>('GET', '/api/auth/status')
      .then((s) => { if (!s.authenticated) erasePhoneCopy(); setCoverRead(Boolean(s.coverRead)); setStatus(s.authenticated ? 'in' : 'out'); })
      .catch(() => setStatus('out'));
  }, []);

  const login = useCallback(async (user: string, password: string) => {
    await api('POST', '/api/login', { user: user || undefined, password });
    setStatus('in');
  }, []);
  const logout = useCallback(async () => {
    erasePhoneCopy(); // before the request: on a weak signal it can take long
    await api('POST', '/api/logout').catch(() => {});
    clearInventory();
    setStatus('out');
  }, []);

  const value = useMemo(() => ({ status, coverRead, login, logout }), [status, coverRead, login, logout]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth(): AuthValue {
  const v = useContext(Ctx);
  if (!v) throw new Error('Missing AuthProvider');
  return v;
}
