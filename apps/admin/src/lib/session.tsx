'use client';

import { createContext, useContext } from 'react';
import { hasPermission, type Permission } from '@gym/shared';

export interface Session {
  id: string;
  displayName: string | null;
  email: string | null;
  roles: string[];
}

export const SessionContext = createContext<Session | null>(null);
export const useSession = () => useContext(SessionContext);

export function useCan(p: Permission) {
  const s = useSession();
  return !!s && hasPermission(s.roles, p);
}
