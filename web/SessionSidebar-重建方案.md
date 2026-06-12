# 在新版 AgentChat 中重建 SessionSidebar — 实施文档

> 目标读者：Claude Code（先分析代码，再实施）
> 范围：仅前端（`web/`）。后端 session 隔离已存在（`/api/sessions/{id}/abort`、WS URL 携带 `session_id`）。
> 关键约束：**不要照搬旧 `useSessionManager`**——旧版自己驱动 WebSocket，新版 WS 已在 `AgentContext` 内。

---

## 0. 给 Claude Code 的执行顺序

1. **先做「调研任务」（见 §2）**，确认 `AgentContext` 的真实形态，把结论填进本文档的「待确认」处。
2. 调研结论与本文档假设一致 → 按 §4 实施。
3. 不一致（例如 `AgentContext` 已经内置 session 列表、或 WS URL 构造方式不同）→ 在动手前停下来，按真实结构调整 §4 的接入点，**优先保持 §1 的设计原则不变**。

---

## 1. 背景与设计原则

### 1.1 当前架构（新版）

- 路由 `/agent/:alias`，`AgentProvider key={alias}` 按 alias 强制重建。
- 聊天状态、WebSocket 生命周期、`tool_call/tool_result`、审批、模型切换全部在 `AgentContext` 内，组件通过 `useAgent()` 消费。
- 当前 `useAgent()` 暴露的字段**不含**任何 session 管理（`messages / sendMessage / connected / typing / streaming* / currentModel / availableModels / switchModel / deleteMessage / clearAllMessages / abortSession / pendingApproval / respondToApproval`）。
- `AgentProvider` 当前只接收 `agentAlias`。

### 1.2 旧版做法（已废弃，勿照搬）

旧 `useSessionManager` + `sessionStore`(localStorage) **自己**管理 WS：通过 `sendMessage('/new')` 重置上下文、用 `awaitingNewAckRef` 丢弃 `/new` 的确认帧、用 `activeSessionIdRef` 规避闭包过期。这套逻辑在「WS 已搬进 Context」之后是冗余且易错的，必须替换。

### 1.3 新版设计原则（本方案的核心）

> **让 session 维度参与 Provider 的 re-key**：把 key 从 `alias` 改成 `${alias}:${sessionId}`。

- 切换 session → React 拆掉旧 WS、用新 `session_id` 重连 → 后端按 `session_id` 隔离 memory/上下文，新会话天然空白。
- **因此不再需要 `/new` 命令那套丢帧 hack。** 新会话 = 新 UUID = 新 WS 上下文。
- Session 列表客户端持有（localStorage，按 alias 分桶）；后端只接收 `session_id`。
- 这与历史实现一致：WS URL 形如 `/ws/chat?token=…&session_id=<uuid>`。

---

## 2. 调研任务（动手前必须完成）

请用本地工具（`grep`/读取文件）回答下列问题，并把答案补到方括号里：

1. **`AgentContext` 文件路径**：`[ web/src/contexts/AgentContext.tsx ? ]`
2. **WS URL 在哪里构造、是否已带 `session_id`**：
   - 搜索 `ws/chat`、`session_id`、`new WebSocket`、`WebSocketClient`。
   - 结论：`[ 已带 / 未带；构造位置：____ ]`
3. **`AgentProvider` 的 props 签名**：`[ 当前仅 agentAlias ? 是否已有 sessionId ? ]`
4. **是否已存在 session 列表来源**（后端 `GET /api/sessions` 或 context 内 state）：`[ 无 / 有：____ ]`
5. **`Session` 类型定义**（`@/types/session`）是否含 `id / title / created_at / updated_at`：`[ ____ ]`
6. **`generateUUID`、`t()`、`useDraft` 的导入路径**确认：`[ @/lib/uuid, @/lib/i18n, @/hooks/useDraft ]`

> 若 (4) 发现后端已有 session 列表 API，则把 §4.1 的 `sessionStore` 换成调用该 API 的薄封装；其余文件（hook 接口、Sidebar、布局 re-key）保持不变。

---

## 3. 变更清单

| 文件 | 动作 | 说明 |
|---|---|---|
| `web/src/lib/sessionStore.ts` | 新建 | localStorage，按 alias 分桶 + 同标签页 pub/sub |
| `web/src/hooks/useSessionManager.ts` | 新建 | 订阅 store，暴露列表 + 操作 |
| `web/src/components/SessionSidebar.tsx` | 新建/迁移 | 复用旧组件，文案接 `t()` |
| `web/src/pages/AgentChat.tsx` | 修改 | 拆出 workspace 布局 + 按 `alias:session` re-key + 首条消息写标题 |
| `web/src/contexts/AgentContext.tsx` | 修改 | `AgentProvider` 接收 `sessionId`，拼进 WS URL |
| i18n 资源 | 新增 keys | 见 §5 |

---

## 4. 实施细节

### 4.1 `web/src/lib/sessionStore.ts`（新建）

侧边栏在 Provider 外面，拿不到 `useAgent()` 的 `messages`。用共享 store + 自定义事件让 `AgentChatInner` 写标题时侧边栏能刷新（`storage` 事件只跨标签页触发，所以同标签页要自己 `dispatchEvent`）。

```typescript
// web/src/lib/sessionStore.ts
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

> 若 `Session` 类型字段不同，以真实类型为准；本 store 只依赖 `id / title / created_at / updated_at`。

### 4.2 `web/src/hooks/useSessionManager.ts`（新建）

```typescript
// web/src/hooks/useSessionManager.ts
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

### 4.3 `web/src/components/SessionSidebar.tsx`（迁移旧组件）

旧组件结构、`groupByDate`、搜索、hover 删除、CSS 变量**全部保留**，仅把硬编码英文换成 `t()`。

- New chat 按钮：`{t('agent.session_new')}`
- 搜索框 `placeholder={t('agent.session_search')}`
- 空态：`{t('agent.session_empty')}`
- 分组 label：保持 `groupByDate` 纯逻辑（返回英文 key），渲染时映射：

```tsx
const LABEL_KEY: Record<string, string> = {
  Today: 'agent.session_today',
  Yesterday: 'agent.session_yesterday',
  'Last 7 days': 'agent.session_last7',
  Older: 'agent.session_older',
};
// 渲染分组标题处：{t(LABEL_KEY[group.label])}
```

Props 接口不变：

```typescript
interface SessionSidebarProps {
  sessions: Session[];
  activeSessionId: string | null;
  onSelectSession: (id: string) => void;
  onNewChat: () => void;
  onDeleteSession: (id: string) => void;
}
```

### 4.4 `web/src/pages/AgentChat.tsx`（修改）

把默认导出拆成「侧边栏 + 按 `alias:session` re-key 的 Provider」。

```tsx
import { useSessionManager } from '@/hooks/useSessionManager';
import { sessionStore } from '@/lib/sessionStore';
import SessionSidebar from '@/components/SessionSidebar';

export default function AgentChat() {
  const { alias } = useParams<{ alias: string }>();
  if (!alias) return <Navigate to="/agents" replace />;
  return <AgentWorkspace agentAlias={alias} />;
}

function AgentWorkspace({ agentAlias }: { agentAlias: string }) {
  const { sessions, activeSessionId, newChat, selectSession, deleteSession } =
    useSessionManager(agentAlias);

  return (
    // translate="no" 上移到最外层，覆盖侧边栏里的动态 session 标题（同 #7057 的理由）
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
```

`AgentChatInner` 两处小改：

1. **外层容器**：去掉 `translate="no"`（已上移），高度类改为可嵌入 flex 行：
   ```diff
   - <div translate="no" className="notranslate flex flex-col h-[calc(100vh-3.5rem)]">
   + <div className="flex-1 flex flex-col min-w-0 h-full">
   ```
2. **接收 `onFirstMessage` 并在发送前回调**（顺带处理「未选中任何 session 时先建一个」）：
   ```diff
   - function AgentChatInner({ agentAlias }: { agentAlias: string }) {
   + function AgentChatInner({ agentAlias, onFirstMessage }:
   +   { agentAlias: string; onFirstMessage?: (text: string) => void }) {
   ```
   ```diff
     const handleSend = () => {
       const trimmed = input.trim();
       if (!trimmed || !connected) return;
   +   onFirstMessage?.(trimmed);   // 首条消息写标题 + bump updated_at
       sendMessage(trimmed);
       setInput('');
       clearDraft();
       ...
     };
   ```

> 关于「未选中 session 时第一条消息」：若希望「不点 New chat 也能直接开聊」，可在 `AgentWorkspace` 里：当 `activeSessionId === null` 且用户开始输入/发送时，先 `newChat()` 再发。最简实现是把 `onFirstMessage` 改成 `ensureSession(text)`：无 active 时先 `create` 一个、`setActiveSessionId`、再 `touch`。**注意**：这会触发 Provider re-key，需保证当前输入不丢——推荐把「New chat 显式创建」作为默认入口，输入框在 `activeSessionId === null` 时禁用并提示「点击 New chat 开始」，避免 re-key 竞态。请在实施时二选一并记录决定。

### 4.5 `web/src/contexts/AgentContext.tsx`（修改 — 依赖 §2 调研结论）

让 `AgentProvider` 接收 `sessionId` 并拼进 WS URL：

```diff
- export function AgentProvider({ agentAlias, children }:
-   { agentAlias: string; children: React.ReactNode }) {
+ export function AgentProvider({ agentAlias, sessionId, children }:
+   { agentAlias: string; sessionId?: string; children: React.ReactNode }) {
```

WS URL 构造处（具体位置以 §2.2 调研为准）：

```diff
- const url = `${base}/ws/chat?token=${token}`;
+ const sid = sessionId ?? generateUUID();
+ const url = `${base}/ws/chat?token=${token}&session_id=${sid}`;
```

要点：
- 因为 Provider 已按 `alias:sessionId` re-key，每次切换都会用新 `session_id` 重连，**无需** `/new` 命令。
- 若 `sessionId` 为空（draft 态），用临时 UUID，保证 WS 仍可连接。
- `abortSession` 等仍按当前 session_id 工作，无需改动。

---

## 5. 需新增的 i18n keys

```
agent.session_new        New chat
agent.session_search     Search sessions...
agent.session_empty      No sessions yet
agent.session_today      Today
agent.session_yesterday  Yesterday
agent.session_last7      Last 7 days
agent.session_older      Older
```

（中文资源同步补对应翻译。）

---

## 6. 验收标准

- [ ] `/agent/:alias` 进入后左侧显示 SessionSidebar，右侧为原聊天界面，布局为左右 flex，整体高度 `calc(100vh-3.5rem)`。
- [ ] 点击 **New chat** 创建新会话并切换；右侧 WS 重连、transcript 清空。
- [ ] 在某会话发送首条消息后，侧边栏该会话标题更新为消息前 50 字、并置顶（updated_at 更新）。
- [ ] 切换会话：右侧 WS 用对应 `session_id` 重连，上下文隔离正确（后端 memory 按 session 隔离）。
- [ ] 删除会话：从列表移除；若删的是当前会话，回到 draft 态。
- [ ] 搜索：按标题实时过滤，分组（Today/Yesterday/Last 7 days/Older）正确。
- [ ] 刷新页面 session 列表持久（localStorage）；多标签页打开同一 alias 时列表同步（storage 事件）。
- [ ] 浏览器自动翻译开启时，侧边栏动态标题不再触发 `removeChild` 崩溃（`translate="no"` 已覆盖）。
- [ ] `tsc` / lint 通过；无未使用导入。

---

## 7. 风险与注意

1. **Provider re-key 竞态**：切换/新建会触发 WS 重连，确认 `AgentContext` 的 cleanup（关闭旧 WS、清理定时器/重连逻辑）正确，否则会泄漏连接。重点检查 §2.2 找到的 WS 生命周期 `useEffect` 的依赖与清理。
2. **draft 输入丢失**：`useDraft` key 已按 `agent-chat.${agentAlias}`，re-key 不影响草稿；但若把 draft 也按 session 区分，需把 key 改成 `${alias}.${sessionId}`。按需决定。
3. **后端是否真有 session 列表**：如 §2.4 发现后端权威 session 列表，应改为服务端为准（`sessionStore` 退化为 API 封装），避免「客户端列表与后端 memory 不一致」。
4. **session_id 为空时的后端行为**：确认后端对「全新 `session_id`」是否惰性建会话；本方案假设是（与 memory 按 session_id 隔离一致）。若不是，需要在首条消息前显式调用建会话 API。
