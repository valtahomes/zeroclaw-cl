import { generateUUID } from '@/lib/uuid';
import type { Session } from '@/types/session';

const KEY = (alias: string) => `zeroclaw_sessions.${alias}`;
const EVT = 'zeroclaw:sessions-changed';

function loadAll(alias: string): Session[] {
  try {
    const raw = localStorage.getItem(KEY(alias));
    return raw ? (JSON.parse(raw) as Session[]) : [];
  } catch {
    return [];
  }
}

function saveAll(alias: string, list: Session[]) {
  try {
    localStorage.setItem(KEY(alias), JSON.stringify(list));
  } catch {
    // Best-effort local cache; ignore quota/storage failures.
  }
  window.dispatchEvent(new CustomEvent(EVT, { detail: { alias } }));
}

export const sessionStore = {
  EVT,

  list(alias: string): Session[] {
    return loadAll(alias).sort(
      (a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime(),
    );
  },

  create(alias: string): string {
    const now = new Date().toISOString();
    const session: Session = {
      id: generateUUID(),
      title: 'New chat',
      created_at: now,
      updated_at: now,
      messages: [],
      status: 'active',
    };
    const all = loadAll(alias);
    all.push(session);
    saveAll(alias, all);
    return session.id;
  },

  touch(alias: string, id: string, firstMessage?: string) {
    const all = loadAll(alias);
    const session = all.find((item) => item.id === id);
    if (!session) return;
    if (firstMessage && (!session.title || session.title === 'New chat')) {
      session.title = firstMessage.slice(0, 50) + (firstMessage.length > 50 ? '…' : '');
    }
    session.updated_at = new Date().toISOString();
    saveAll(alias, all);
  },

  remove(alias: string, id: string) {
    saveAll(alias, loadAll(alias).filter((session) => session.id !== id));
  },
};
