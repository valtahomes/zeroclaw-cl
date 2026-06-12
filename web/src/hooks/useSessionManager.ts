import { useCallback, useEffect, useState } from 'react';
import { sessionStore } from '@/lib/sessionStore';
import type { Session } from '@/types/session';

export function useSessionManager(alias: string) {
  const [sessions, setSessions] = useState<Session[]>(() => sessionStore.list(alias));
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);

  useEffect(() => {
    const refresh = () => setSessions(sessionStore.list(alias));
    refresh();
    window.addEventListener(sessionStore.EVT, refresh);
    window.addEventListener('storage', refresh);
    return () => {
      window.removeEventListener(sessionStore.EVT, refresh);
      window.removeEventListener('storage', refresh);
    };
  }, [alias]);

  const newChat = useCallback(() => {
    const id = sessionStore.create(alias);
    setActiveSessionId(id);
  }, [alias]);

  const selectSession = useCallback((id: string) => setActiveSessionId(id), []);

  const deleteSession = useCallback((id: string) => {
    sessionStore.remove(alias, id);
    setActiveSessionId((current) => (current === id ? null : current));
  }, [alias]);

  return { sessions, activeSessionId, newChat, selectSession, deleteSession };
}
