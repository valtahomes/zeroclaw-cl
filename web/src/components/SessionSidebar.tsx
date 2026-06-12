import { useMemo, useState } from 'react';
import { Plus, Search, Trash2 } from 'lucide-react';
import { t } from '@/lib/i18n';
import type { Session } from '@/types/session';

interface SessionSidebarProps {
  sessions: Session[];
  activeSessionId: string | null;
  onSelectSession: (id: string) => void;
  onNewChat: () => void;
  onDeleteSession: (id: string) => void;
}

function groupByDate(sessions: Session[]) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);

  const last7Days = new Date(today);
  last7Days.setDate(last7Days.getDate() - 7);

  const groups: { label: string; sessions: Session[] }[] = [
    { label: 'Today', sessions: [] },
    { label: 'Yesterday', sessions: [] },
    { label: 'Last 7 days', sessions: [] },
    { label: 'Older', sessions: [] },
  ];

  sessions.forEach((session) => {
    const sessionDate = new Date(session.updated_at);
    sessionDate.setHours(0, 0, 0, 0);

    if (sessionDate.getTime() === today.getTime()) {
      groups[0]?.sessions.push(session);
    } else if (sessionDate.getTime() === yesterday.getTime()) {
      groups[1]?.sessions.push(session);
    } else if (sessionDate > last7Days) {
      groups[2]?.sessions.push(session);
    } else {
      groups[3]?.sessions.push(session);
    }
  });

  return groups.filter((group) => group.sessions.length > 0);
}

const LABEL_KEY: Record<string, string> = {
  Today: 'agent.session_today',
  Yesterday: 'agent.session_yesterday',
  'Last 7 days': 'agent.session_last7',
  Older: 'agent.session_older',
};

export default function SessionSidebar({
  sessions,
  activeSessionId,
  onSelectSession,
  onNewChat,
  onDeleteSession,
}: SessionSidebarProps) {
  const [searchQuery, setSearchQuery] = useState('');

  const filteredSessions = useMemo(() => {
    const query = searchQuery.toLowerCase().trim();
    if (!query) return sessions;
    return sessions.filter((session) => session.title.toLowerCase().includes(query));
  }, [sessions, searchQuery]);

  const groupedSessions = groupByDate(filteredSessions);

  return (
    <div className="w-80 flex-shrink-0 border-r flex flex-col" style={{ borderColor: 'var(--pc-border)', background: 'var(--pc-bg-surface)' }}>
      <div className="p-4 border-b" style={{ borderColor: 'var(--pc-border)' }}>
        <button
          type="button"
          onClick={onNewChat}
          className="btn-electric w-full flex items-center justify-center gap-2 rounded-xl"
          style={{ padding: '0.625rem 1rem', color: 'white' }}
        >
          <Plus className="h-4 w-4" />
          {t('agent.session_new')}
        </button>
      </div>

      <div className="p-4 border-b" style={{ borderColor: 'var(--pc-border)' }}>
        <div className="relative">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2" style={{ color: 'var(--pc-text-muted)' }} />
          <input
            type="text"
            placeholder={t('agent.session_search')}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="input-electric w-full pl-10 pr-4 py-2 text-sm"
          />
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-2">
        {groupedSessions.length === 0 ? (
          <div className="p-6 text-center text-sm" style={{ color: 'var(--pc-text-muted)' }}>
            {t('agent.session_empty')}
          </div>
        ) : (
          groupedSessions.map((group) => (
            <div key={group.label} className="mb-4">
              <div className="px-2 py-2 text-[10px] font-semibold uppercase tracking-wider" style={{ color: 'var(--pc-text-faint)' }}>
                {t(LABEL_KEY[group.label] || 'agent.session_older')}
              </div>
              <div className="space-y-1">
                {group.sessions.map((session) => {
                  const active = activeSessionId === session.id;
                  return (
                    <div
                      key={session.id}
                      className="group flex items-center justify-between gap-2 rounded-xl px-3 py-2 transition-colors"
                      style={{
                        background: active ? 'var(--pc-accent-glow)' : 'transparent',
                        color: active ? 'var(--pc-accent)' : 'var(--pc-text-primary)',
                      }}
                      onMouseEnter={(e) => {
                        if (!active) e.currentTarget.style.background = 'var(--pc-bg-elevated)';
                      }}
                      onMouseLeave={(e) => {
                        if (!active) e.currentTarget.style.background = 'transparent';
                      }}
                    >
                      <button
                        type="button"
                        className="min-w-0 flex-1 text-left"
                        onClick={() => onSelectSession(session.id)}
                      >
                        <p className="truncate text-sm font-medium">{session.title}</p>
                        <p className="text-[10px]" style={{ color: 'var(--pc-text-faint)' }}>
                          {new Date(session.updated_at).toLocaleTimeString()}
                        </p>
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteSession(session.id);
                        }}
                        className="rounded-lg p-1.5 opacity-0 transition-opacity group-hover:opacity-100"
                        style={{ color: 'var(--pc-text-muted)' }}
                        title={t('agent.session_delete')}
                        aria-label={t('agent.session_delete')}
                        onMouseEnter={(e) => { e.currentTarget.style.color = '#f87171'; }}
                        onMouseLeave={(e) => { e.currentTarget.style.color = 'var(--pc-text-muted)'; }}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
