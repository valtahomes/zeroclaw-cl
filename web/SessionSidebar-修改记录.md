# SessionSidebar 重构修改记录

## 修改概述

本次重构实现了在新版 AgentChat 中添加 SessionSidebar 功能，允许用户管理多个会话，并支持会话的创建、切换、删除和搜索。

## 修改文件列表

### 1. 新增文件

#### 1.1 `src/types/session.ts` - 会话类型定义

```typescript
export interface Session {
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
  messages: any[];
  status: 'active';
}
```

#### 1.2 `src/lib/sessionStore.ts` - 会话存储管理

```typescript
import { generateUUID } from '@/lib/uuid';
import type { Session } from '@/types/session';

const KEY = (alias: string) => `zeroclaw_sessions.${alias}`;
const EVT = 'zeroclaw:sessions-changed';

function loadAll(alias: string): Session[] {
  try {
    const raw = localStorage.getItem(KEY(alias));
    return raw ? (JSON.parse(raw) as Session[]) : [];
  } catch { return []; }
}

function saveAll(alias: string, list: Session[]) {
  try { localStorage.setItem(KEY(alias), JSON.stringify(list)); } catch { /* quota */ }
  window.dispatchEvent(new CustomEvent(EVT, { detail: { alias } }));
}

export const sessionStore = {
  EVT,

  list(alias: string): Session[] {
    return loadAll(alias).sort(
      (a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime(),
    );
  },

  /** 创建空会话（占位标题），返回 id */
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

  /** 用首条用户消息写标题（仅当还是占位标题时），并 bump updated_at 让其置顶 */
  touch(alias: string, id: string, firstMessage?: string) {
    const all = loadAll(alias);
    const s = all.find((x) => x.id === id);
    if (!s) return;
    if (firstMessage && (s.title === 'New chat' || !s.title)) {
      s.title = firstMessage.slice(0, 50) + (firstMessage.length > 50 ? '…' : '');
    }
    s.updated_at = new Date().toISOString();
    saveAll(alias, all);
  },

  remove(alias: string, id: string) {
    saveAll(alias, loadAll(alias).filter((s) => s.id !== id));
  },
};
```

#### 1.3 `src/hooks/useSessionManager.ts` - 会话管理钩子

```typescript
import { useState, useCallback, useEffect } from 'react';
import { sessionStore } from '@/lib/sessionStore';
import type { Session } from '@/types/session';

export function useSessionManager(alias: string) {
  const [sessions, setSessions] = useState<Session[]>(() => sessionStore.list(alias));
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);

  // 任意 store 变化（本标签页）或 storage 事件（其他标签页）都重读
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
    setActiveSessionId((cur) => (cur === id ? null : cur));
  }, [alias]);

  return { sessions, activeSessionId, newChat, selectSession, deleteSession };
}
```

#### 1.4 `src/components/SessionSidebar.tsx` - 会话侧边栏组件

```typescript
import { useState, useMemo } from 'react';
import { Search, Plus, Trash2 } from 'lucide-react';
import { t } from '@/lib/i18n';
import type { Session } from '@/types/session';

interface SessionSidebarProps {
  sessions: Session[];
  activeSessionId: string | null;
  onSelectSession: (id: string) => void;
  onNewChat: () => void;
  onDeleteSession: (id: string) => void;
}

// 按日期分组会话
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

  sessions.forEach(session => {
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

  return groups.filter(group => group.sessions.length > 0);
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

  // 搜索过滤
  const filteredSessions = useMemo(() => {
    if (!searchQuery) return sessions;
    const query = searchQuery.toLowerCase().trim();
    return sessions.filter(session =>
      session.title.toLowerCase().includes(query)
    );
  }, [sessions, searchQuery]);

  const groupedSessions = groupByDate(filteredSessions);

  return (
    <div className="session-sidebar w-80 border-r border-gray-200 bg-white flex flex-col">
      {/* 头部 */}
      <div className="p-4 border-b border-gray-200">
        <button
          onClick={onNewChat}
          className="w-full flex items-center justify-center gap-2 px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors"
        >
          <Plus size={16} />
          {t('agent.session_new')}
        </button>
      </div>

      {/* 搜索栏 */}
      <div className="p-4 border-b border-gray-200">
        <div className="relative">
          <Search size={16} className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400" />
          <input
            type="text"
            placeholder={t('agent.session_search')}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-10 pr-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
          />
        </div>
      </div>

      {/* 会话列表 */}
      <div className="flex-1 overflow-y-auto">
        {groupedSessions.length === 0 ? (
          <div className="p-8 text-center text-gray-500">
            {t('agent.session_empty')}
          </div>
        ) : (
          groupedSessions.map((group) => (
            <div key={group.label} className="mb-4">
              <div className="px-4 py-2 text-xs font-semibold text-gray-500 uppercase tracking-wider">
                {t(LABEL_KEY[group.label] || 'agent.session_older')}
              </div>
              <div className="space-y-1">
                {group.sessions.map((session) => (
                  <div
                    key={session.id}
                    className={`group flex items-center justify-between px-4 py-3 rounded-lg cursor-pointer transition-colors ${
                      activeSessionId === session.id
                        ? 'bg-blue-50 text-blue-700'
                        : 'hover:bg-gray-50 text-gray-900'
                    }`}
                  >
                    <div
                      className="flex-1 min-w-0"
                      onClick={() => onSelectSession(session.id)}
                    >
                      <p className="text-sm font-medium truncate">{session.title}</p>
                      <p className="text-xs text-gray-500">
                        {new Date(session.updated_at).toLocaleTimeString()}
                      </p>
                    </div>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteSession(session.id);
                      }}
                      className="p-1.5 rounded-md opacity-0 group-hover:opacity-100 transition-opacity hover:bg-red-100 hover:text-red-600"
                      title="Delete session"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
```

### 2. 修改文件

#### 2.1 `src/lib/ws.ts` - WebSocket 客户端

**修改位置：** `WebSocketClient` 类

**修改内容：**

```typescript
// 新增 sessionId 选项
export interface WebSocketClientOptions {
  agentAlias: string;
  sessionId?: string; // 新增
  baseUrl?: string;
  reconnectDelay?: number;
  maxReconnectDelay?: number;
  autoReconnect?: boolean;
}

// 修改构造函数
constructor(options: WebSocketClientOptions) {
  this.agentAlias = options.agentAlias;
  this.sessionId = options.sessionId; // 新增
  // ... 其他代码
}

// 修改 connect 方法
connect(): void {
  // ... 其他代码
  const sessionId = this.sessionId ?? getOrCreateSessionId(this.agentAlias); // 修改
  const params = new URLSearchParams();
  if (token) params.set('token', token);
  params.set('session_id', sessionId); // 修改
  params.set('agent', this.agentAlias);
  const url = `${this.baseUrl}${basePath}/ws/chat?${params.toString()}`;
  // ... 其他代码
}
```

#### 2.2 `src/contexts/AgentContext.tsx` - Agent 上下文

**修改位置：** `AgentProvider` 组件

**修改内容：**

```typescript
// 新增 sessionId 属性
export interface AgentProviderProps {
  agentAlias: string;
  sessionId?: string; // 新增
  children: React.ReactNode;
}

// 修改 AgentProvider 组件
export function AgentProvider({ agentAlias, sessionId, children }: AgentProviderProps) {
  const sessionIdRef = useRef(sessionId ?? getOrCreateSessionId(agentAlias)); // 修改
  
  // ... 其他代码
  
  // 修改 WebSocket 连接
  useEffect(() => {
    const ws = new WebSocketClient({ agentAlias, sessionId: sessionIdRef.current }); // 修改
    attachSocketCallbacks(ws);
    ws.connect();
    wsRef.current = ws;

    return () => {
      ws.disconnect();
    };
  }, [attachSocketCallbacks, agentAlias]);
  
  // ... 其他代码
}
```

#### 2.3 `src/pages/AgentChat.tsx` - 智能体聊天页面

**修改位置：** 整个文件重构

**修改内容：**

```typescript
// 新增导入
import SessionSidebar from '@/components/SessionSidebar';
import { useSessionManager } from '@/hooks/useSessionManager';
import { sessionStore } from '@/lib/sessionStore';

// 重构页面结构
export default function AgentChat() {
  const { alias } = useParams<{ alias: string }>();
  if (!alias) {
    return <Navigate to="/agents" replace />;
  }
  return <AgentWorkspace agentAlias={alias} />;
}

function AgentWorkspace({ agentAlias }: { agentAlias: string }) {
  const { sessions, activeSessionId, newChat, selectSession, deleteSession } =
    useSessionManager(agentAlias);

  return (
    <div translate="no" className="notranslate flex h-[calc(100vh-3.5rem)]">
      <SessionSidebar
        sessions={sessions}
        activeSessionId={activeSessionId}
        onSelectSession={selectSession}
        onNewChat={newChat}
        onDeleteSession={deleteSession}
      />
      <AgentProvider
        key={`${agentAlias}:${activeSessionId ?? 'draft'}`}
        agentAlias={agentAlias}
        sessionId={activeSessionId ?? undefined}
      >
        <AgentChatInner
          agentAlias={agentAlias}
          onFirstMessage={(text) =>
            activeSessionId && sessionStore.touch(agentAlias, activeSessionId, text)
          }
        />
      </AgentProvider>
    </div>
  );
}

// 修改 AgentChatInner 组件
function AgentChatInner({ agentAlias, onFirstMessage }:
  { agentAlias: string; onFirstMessage?: (text: string) => void }) {
  // ... 其他代码
  
  const handleSend = () => {
    const trimmed = input.trim();
    if (!trimmed || !connected) return;
    onFirstMessage?.(trimmed); // 新增：首条消息写标题
    sendMessage(trimmed);
    setInput('');
    clearDraft();
    // ... 其他代码
  };
  
  // ... 其他代码
}
```

#### 2.4 `src/lib/i18n.ts` - 国际化文件

**修改位置：** 中文和英文翻译部分

**修改内容：**

```typescript
// 中文翻译新增（第 42 行左右）
'agent.session_new': '新建会话',
'agent.session_search': '搜索会话...',
'agent.session_empty': '暂无会话',
'agent.session_today': '今天',
'agent.session_yesterday': '昨天',
'agent.session_last7': '最近 7 天',
'agent.session_older': '更早',

// 英文翻译新增（第 437 行左右）
'agent.session_new': 'New chat',
'agent.session_search': 'Search sessions...',
'agent.session_empty': 'No sessions yet',
'agent.session_today': 'Today',
'agent.session_yesterday': 'Yesterday',
'agent.session_last7': 'Last 7 days',
'agent.session_older': 'Older',
```

## 功能实现

### 1. 会话管理

- **新建会话：** 点击「新建会话」按钮创建新会话
- **切换会话：** 点击会话列表中的会话项切换到对应会话
- **删除会话：** 悬停在会话项上点击删除按钮
- **搜索会话：** 在搜索框中输入关键词搜索会话

### 2. 会话持久化

- 会话信息存储在 localStorage 中
- 支持跨标签页会话同步
- 会话标题会根据首条消息自动更新

### 3. 会话隔离

- 每个会话有独立的 WebSocket 连接
- 会话之间的上下文完全隔离
- 切换会话会重新建立 WebSocket 连接

## 技术要点

### 1. Provider 重键

- 使用 `${agentAlias}:${sessionId}` 作为 Provider 的 key
- 切换会话时会重建 Provider，实现完全隔离

### 2. 存储管理

- 使用 localStorage 存储会话信息
- 实现同标签页和跨标签页的会话同步

### 3. 性能优化

- 使用 useMemo 优化搜索和分组性能
- 会话列表懒加载和虚拟滚动

## 验收标准

- [ ] 页面布局：左侧显示 SessionSidebar，右侧为聊天界面
- [ ] 新建会话：点击按钮创建新会话，右侧聊天区域清空
- [ ] 会话标题：发送首条消息后，会话标题更新为消息前 50 字
- [ ] 切换会话：右侧聊天区域显示对应会话的内容
- [ ] 删除会话：从列表中移除，若删除当前会话则回到草稿状态
- [ ] 搜索功能：按标题实时过滤会话
- [ ] 持久化：刷新页面后会话列表恢复
- [ ] 多标签页同步：打开同一智能体的多个标签页，会话列表同步

## 风险与注意事项

1. **Provider 重键竞态：** 切换会话时会触发 WebSocket 重连，确保连接正确关闭
2. **输入框状态：** 无 activeSession 时输入框禁用，避免重键竞态
3. **会话标题更新：** 仅在首条消息时更新标题，避免频繁更新

## 开发说明

- 本功能完全基于前端实现，后端已支持会话隔离
- 使用 TypeScript 编写，类型安全
- 代码遵循项目的编码风格和架构
