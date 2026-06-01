# 远端服务版 Workspace 隔离、Write Key 和 PASSWORD 保护详细设计

## 设计结论

根据最新产品方向，Workshop 要从“本地工具”走向“远端服务”。因此 workspace 不能再沿用当前本地 `cwd` 设计，也不能把本地 project directory 当作 trace 隔离空间。

本方案以远端服务为目标重设 workspace：

- workspace 是服务端数据库中的一等资源，不依赖本地目录。
- UI active workspace 是每个浏览器/客户端自己的选择，不是 daemon 全局状态。
- SDK trace 归属只由 `RAINDROP_WRITE_KEY` 决定，不受 UI 当前选择影响。
- Workshop UI 由配置文件中的 `PASSWORD` 保护；密码不进入数据库。
- 服务器端模式下暂时禁用 agent replay、本地 agent ask、Claude/Codex 本地 session 读取等依赖本机 cwd 的能力；不删除代码，但必须用开关隔离。
- 当前本地 workspace 逻辑应从新 workspace 体系中移除；未来如重新设计 agent/replay，必须作为独立远端能力重新建模，不能复用本地 cwd workspace。

## 当前实现扫描

### 当前 workspace 是本地项目目录

当前实现的 workspace 实际是 local project context：

- `src/active-workspace.ts`
  - 状态文件：`~/.raindrop/active-workspace.json`
  - 数据结构只有 `cwd` 和 `updated_at`
  - `setActiveWorkspace(cwd)` 要求 cwd 是本机存在的目录
- `src/index.ts`
  - `raindrop workshop` 启动后会把 `process.cwd()` POST 到 `/api/workspace/active`
- `src/server.ts`
  - `GET /api/workspace/active`
  - `GET /api/workspace/registered`
  - `POST /api/workspace/active`
  - 切换后刷新 replay project、Claude loadout，并广播 `workspace_changed`
- `app/src/components/ConnectionIndicator.tsx`
  - 有 workspace 下拉，但列的是本机 registered cwd
- `app/src/components/MessagePane.tsx`
  - 显示 `ConnectionIndicator`
  - 监听 `workspace_changed` 后重置 chat/session

这个设计适合本地工具，因为它回答的是“当前 agent 应该在哪个本地项目目录运行”。它不适合作为远端服务 workspace，因为远端服务没有用户本机目录，也不应依赖 cwd。

### 当前 trace 数据没有 workspace 隔离

现有 trace 相关表没有 workspace 字段：

- `runs`
- `spans`
- `live_events`
- `saved_events`
- `saved_folders`
- `saved_run_cache`
- `annotations`

现有 DB helper 也是全局查询/写入：

- `getRuns()`
- `getRunWithSpans(runId)`
- `getRunById(runId)`
- `getSpanById(spanId)`
- `getSpanPayloadColumn(spanId, target)`
- `clearAll()`
- saved/annotation helpers
- `/api/traces/query`

所以远端版 workspace 需要从数据模型开始重建隔离边界。

### 当前安全模型是 local access，不是远端鉴权

现有保护包括：

- loopback socket 限制
- Host/Origin 检查
- ingestion CORS 白名单
- WebSocket `verifyClient`

这些适合本地 daemon，不足以保护远端服务。远端服务需要：

- UI/API 登录态
- PASSWORD 配置读取
- WebSocket 登录校验
- ingestion write key 校验
- 不再依赖 loopback 作为主要安全边界

## 本地 workspace 目录和状态的归属判断

这次设计的关键点是：旧实现里的 “workspace” 其实混合了三类东西：

1. Workshop 产品数据：traces、saved、annotations、chat/messages 等。
2. 本地 agent/replay 运行上下文：cwd、命令、端口、Claude/Codex session。
3. 本机私密配置和运行时缓存：`.env`、provider key、日志、安装记录。

远端服务版只能把第 1 类纳入服务端 workspace。第 2 类本期不进入远端服务版：代码可以保留，但在服务器端模式下必须通过 feature flag 禁用。第 3 类不应上传到服务端。

| 旧位置 / 数据 | 当前用途 | 是否进入服务端 workspace | 最终处理 |
| --- | --- | --- | --- |
| `~/.raindrop/raindrop_workshop.db` | Workshop traces、saved、annotations、sessions/messages 等产品数据 | 是，核心迁移对象 | 新增 workspace 维度；旧数据回填默认 workspace |
| `~/.raindrop/active-workspace.json` | 本机当前 cwd 选择 | 否 | 废弃；远端 active workspace 改为浏览器 localStorage + request header |
| `<cwd>/.raindrop/agents.yaml` | 本地 replay agent 的 command/cwd/input/models | 否 | 不自动上传；服务器端模式下禁用读取和注册 |
| `~/.raindrop/replay-projects.json` | 本地 replay project 注册表，包含 cwd、命令、端口 | 否 | 仅属于本地模式；服务器端模式不读取、不暴露 |
| `~/.raindrop/agents.json` | legacy agent URL/context 配置 | 否 | 服务器端模式禁用；未来远端 agent endpoint 需另行设计 |
| `~/.claude/projects/<cwd>/*.jsonl` | Claude 本地会话历史 | 否 | 不自动上传；只允许用户显式 import，且需进入独立 conversation 数据模型 |
| `$CODEX_HOME/sessions` / `~/.codex/sessions` | Codex 本地会话历史 | 否 | 同上，不默认进入服务端 |
| `<cwd>/.env` / `.env.local` | SDK endpoint、provider key、`RAINDROP_WRITE_KEY`、本地调试配置 | 否 | 永不上传；服务端只保存 write key hash，不保存 raw key |
| `~/.raindrop/install-registry.json` | MCP/skill/local install 记录 | 否 | 本地安装账本，不迁移 |
| `~/.raindrop/migrations/*` | SQLite migration 运行记录 | 否 | 服务端部署自行管理 migration |
| `~/.raindrop/replay-*.log`、pid/port/startup 文件 | 本地运行时日志/缓存 | 否 | 不迁移，不进入产品 workspace |

因此，“之前本地 workspace 目录下保存的东西”不是一股脑搬到服务端。最终原则是：

- 产品数据服务端化。
- 本地路径、命令、端口、日志、安装记录不服务端化。
- secrets 不服务端化。
- 本地 agent 会话不默认服务端化。
- 本期服务器端模式禁用 agent replay；如果未来要做远端 agent/replay，要重建一套远端安全模型，而不是迁移本地 cwd 模型。

## 要移除或隔离的本地 workspace 逻辑

远端 workspace 设计中不再使用这些逻辑作为 workspace 来源：

- `~/.raindrop/active-workspace.json`
- `/api/workspace/active`
- `/api/workspace/registered`
- `POST /api/workspace/active`
- `workspace_changed` 表示 cwd 切换的语义
- `ConnectionIndicator` 中的 cwd workspace 下拉
- `raindrop workshop` 启动时自动激活 `process.cwd()`
- install registry 中 local cwd 作为 workspace 列表来源

处理方式：

1. 本期不删除旧代码，降低回滚风险。
2. 新增服务器端模式开关，在服务器端模式下禁用本地 workspace、agent replay、本地 session 读取和 agent ask 入口。
3. 旧本地功能如果还要给开发者本地使用，只能在 local mode 下可见；不能参与服务器端 workspace 隔离。
4. 后续如果重新引入远端 agent/replay，应新开设计，不在本 Plan 范围内。

本 Plan 后续所有 “workspace” 均指远端 trace workspace，不再指本地 cwd。

## 服务器端模式和功能开关

新增运行模式：

```env
RAINDROP_WORKSHOP_MODE=server
RAINDROP_AGENT_REPLAY_ENABLED=false
```

规则：

- `RAINDROP_WORKSHOP_MODE=server` 是远端部署模式。
- server mode 下 `RAINDROP_AGENT_REPLAY_ENABLED` 默认 false；即使未显式配置，也禁用本地 agent/replay。
- local mode 可继续使用旧 agent/replay 代码，便于本地开发和回滚。
- server mode 禁止从本机 cwd、`~/.claude`、`~/.codex`、`~/.raindrop/replay-projects.json` 推导产品 workspace。

server mode 下必须禁用的后端入口：

- `/api/workspace/active`
- `/api/workspace/registered`
- `POST /api/workspace/active`
- replay project register/refresh/source/run context 相关接口
- agent ask / agent UI command 相关接口
- Claude/Codex local session loadout 相关接口

禁用语义：

- 优先返回 `404`，避免远端产品暴露本地-only 能力。
- 如前端需要区分，可返回 `404` 且 body 为 `{ "code": "feature_disabled" }`。
- WebSocket 不接受 agent/replay 相关 message；收到后返回 `feature_disabled` error，不广播。

server mode 下必须隐藏的前端入口：

- `ConnectionIndicator` 中的 cwd workspace 下拉。
- replay/source run/agent ask 入口。
- Claude/Codex 本地 session 列表和 resume command。
- 任何提示用户读取 `<cwd>/.env` 或本地 agent 配置的服务器端 UI 文案。

## 目标模型

### 服务端最终保存什么

远端服务版 workspace 保存这些数据：

- `workspaces`：workspace 本身。
- `workspace_write_keys`：每个 workspace 的 write key 元数据和 hash。
- trace 数据：`runs`、`spans`、`live_events`。
- 用户整理数据：`saved_events`、`saved_folders`、`saved_run_cache`。
- 标注数据：`annotations`。
- 可选 chat 数据：仅当它是 Workshop 自己的远端会话数据时才纳入；本期不迁移 Claude/Codex 本地日志。

服务端明确不保存：

- raw `RAINDROP_WRITE_KEY`。
- `PASSWORD`。
- `.env` / `.env.local` 里的 provider keys。
- 本地 cwd、本地 shell command、本地端口、本地日志。
- Claude/Codex 本机会话文件，除非用户显式 import。
- install registry、migration cache、pid/port/runtime 文件。
- 本地 replay/agent 配置；本期 server mode 禁用这些能力。

### Workspace 数据模型

新增 `workspaces`：

```ts
workspaces
- id text primary key
- name text not null
- slug text not null unique
- description text null
- created_at integer not null
- updated_at integer not null
- archived_at integer null
- is_default integer not null default 0
```

约束：

- 系统必须至少有一个未 archived workspace。
- 新安装启动时创建默认 workspace。
- 旧数据迁移进入默认 workspace。
- workspace 名称用于 UI；workspace id 用于 API 和 DB 关联。

### Write Key 数据模型

新增 `workspace_write_keys`：

```ts
workspace_write_keys
- id text primary key
- workspace_id text not null references workspaces(id)
- label text not null
- key_hash text not null unique
- key_prefix text not null
- key_suffix text not null
- created_at integer not null
- revoked_at integer null
- last_used_at integer null
```

规则：

- raw key 使用高熵随机值，例如 `rdwk_...`。
- 数据库只保存 hash、prefix、suffix。
- 创建时只返回一次 raw key。
- revoke 设置 `revoked_at`，不物理删除。

### Trace 数据模型

给 trace 派生表增加 `workspace_id`：

- `runs.workspace_id`
- `live_events.workspace_id`
- `saved_events.workspace_id`
- `saved_folders.workspace_id`
- `saved_run_cache.workspace_id`
- `annotations.workspace_id`

`spans` 第一版不增加 `workspace_id`，通过 `runs.workspace_id` 归属：

- `spans.run_id -> runs.id`
- 所有 span 读取必须先 join 或校验 run workspace

如果未来要允许不同 workspace 中存在相同 trace id，则需要引入内部 `run_uid`。当前先保持 run id 全局唯一，降低迁移风险。

索引：

- `idx_workspaces_active(archived_at, created_at)`
- `idx_runs_workspace_updated(workspace_id, last_updated_at)`
- `idx_runs_workspace_event_id(workspace_id, event_id)`
- `idx_live_workspace_trace(workspace_id, trace_id, timestamp)`
- `idx_saved_events_workspace_saved_at(workspace_id, saved_at)`
- `idx_saved_folders_workspace_name(workspace_id, name)`
- `idx_saved_cache_workspace_id(workspace_id, id)`
- `idx_annotations_workspace_run(workspace_id, run_id)`
- `idx_write_keys_hash(key_hash)`
- `idx_write_keys_workspace(workspace_id, revoked_at)`

`runs_with_hints` 重建后必须包含 `workspace_id`。

## 后端 API 设计

### Auth API

`PASSWORD` 来自配置文件，不进入数据库。

配置来源：

- 远端部署必须显式提供配置文件路径：`RAINDROP_WORKSHOP_CONFIG=/path/to/workshop.env`
- 本地开发可用默认文件：`./workshop.env`
- 文件字段：`PASSWORD=...`

新增接口：

- `GET /api/auth/status`
- `POST /api/auth/login`
- `POST /api/auth/logout`

登录成功后设置 HTTP-only signed cookie。

远端语义：

- 如果配置了 PASSWORD，所有 UI-backed `/api/*` 和 `/ws` 都需要登录。
- `/api/auth/*` 和 `/health` 不需要登录。
- ingestion `/v1/*` 不走 PASSWORD，走 write key。
- 密码变更后旧 cookie 自动失效。

### Workspace API

新增一等 workspace API：

- `GET /api/workspaces`
- `POST /api/workspaces`
- `GET /api/workspaces/:workspaceId`
- `PATCH /api/workspaces/:workspaceId`
- `DELETE /api/workspaces/:workspaceId`

删除语义：

- 默认实现为 archive：设置 `archived_at`。
- 默认 workspace 不允许 archive，除非先指定新的 default。
- 至少保留一个 active workspace。

### Active Workspace 选择

远端服务不能使用全局 active workspace。active workspace 应由客户端持有：

- 前端将当前 workspace id 存在 localStorage。
- 每个 UI API 请求带 `X-Raindrop-Workspace-Id`。
- 如果 header 缺失，服务端返回默认 workspace 数据。
- 如果 workspace 不存在或 archived，返回 `404`。
- WebSocket 连接后客户端发送 `{ type: "workspace_select", workspace_id }`。

不再使用：

- `POST /api/workspace/active`
- `workspace_changed` 作为服务端全局状态

新增事件：

- `workspace_updated`
- `workspace_archived`
- `workspace_keys_updated`
- trace realtime 事件按 workspace_id 分发

### Write Key API

- `GET /api/workspaces/:workspaceId/write-keys`
- `POST /api/workspaces/:workspaceId/write-keys`
- `DELETE /api/workspaces/:workspaceId/write-keys/:keyId`

权限边界：

- 这些接口属于 UI-backed API，需要 PASSWORD 登录。
- write key 只能管理所属 workspace。

### Ingestion API

所有 ingestion 路径必须校验 write key：

- `/v1/traces`
- `/v1/otel/v1/traces`
- `/otel/v1/traces`
- `/v1/live`
- `/v1/events/track`
- `/v1/events/track_partial`
- `/v1/users/identify`
- `/v1/signals/track`

支持 key 位置：

- `Authorization: Bearer <RAINDROP_WRITE_KEY>`
- `X-Raindrop-Write-Key: <RAINDROP_WRITE_KEY>`
- `X-RD-Write-Key: <RAINDROP_WRITE_KEY>`

行为：

- missing/invalid/revoked key 返回 `401`。
- valid key resolve 到 workspace_id。
- trace 写入该 workspace_id。
- UI 当前选择不会影响 trace 归属。

## 读取隔离

所有 trace-derived API 必须用 `workspace_id` 过滤：

- run list
- active/latest run
- run detail
- span meta
- span payload
- span context
- run outline
- run search
- convo runs
- live event tail
- saved runs
- saved folders
- saved cache
- annotations
- import-run

服务器端模式下这些本地-only 能力不做 workspace 隔离，因为它们整体禁用：

- replay context/source run
- agent ask
- agent UI command
- Claude/Codex local session loadout

直接打开其他 workspace 的 trace URL：

- API 返回 404。
- UI 显示“不在当前 workspace 或不存在”。

`clearAll` 改为只清当前 workspace：

- `POST /api/clear` 必须带 workspace id。
- 不再全库清空，除非新增显式 admin 级 endpoint。

## Raw SQL / MCP 隔离

`/api/traces/query` 和 MCP `query_traces` 必须强制 workspace 过滤。

方案：

- API 从 `X-Raindrop-Workspace-Id` 解析 workspace。
- 将用户 SQL 包在 workspace-scoped CTE 中。
- 禁止用户 CTE，避免覆盖保护 CTE。
- 禁止访问 `main.runs`、`main.spans`、`workspace_write_keys`、`workspaces`、`sqlite_schema`。

示意：

```sql
WITH
  runs AS (SELECT * FROM main.runs WHERE workspace_id = ?),
  runs_with_hints AS (SELECT * FROM main.runs_with_hints WHERE workspace_id = ?),
  spans AS (
    SELECT s.*
    FROM main.spans s
    JOIN main.runs r ON r.id = s.run_id
    WHERE r.workspace_id = ?
  ),
  live_events AS (SELECT * FROM main.live_events WHERE workspace_id = ?),
  annotations AS (SELECT * FROM main.annotations WHERE workspace_id = ?)
SELECT * FROM (<user select>) LIMIT ?
```

MCP tools 如果还面向远端服务，需要补充 workspace 上下文：

- 优先读取 UI 当前 workspace。
- 或允许工具参数显式传 `workspace_id`。
- 禁止默认读全库。

## Realtime 设计

WebSocket client state：

```ts
type ClientState = {
  ws: WebSocket;
  workspaceId: string;
  viewedRunId: string | null;
  selectedSpanId: string | null;
};
```

连接流程：

1. WebSocket 握手校验 PASSWORD cookie。
2. 连接建立后客户端发送 `workspace_select`。
3. 服务端记录该 client 当前 workspace。
4. trace 更新只发给相同 workspace 的 clients。

需要过滤的事件：

- `spans`
- `live`
- `annotation`
- `clear`

server mode 下禁用：

- `agent_ui_command`
- replay 相关 trace 更新

workspace 管理事件可全量广播给已登录 UI：

- `workspace_created`
- `workspace_updated`
- `workspace_archived`
- `workspace_keys_updated`

## 前端设计

### 移除服务器端 UI 中的本地能力入口

服务器端模式下隐藏当前 `ConnectionIndicator` 中的 cwd workspace 下拉。

本期不删除本地功能代码，但必须在 UI 上按 mode/feature flag 禁用：

- 不显示 project context/agent status。
- 不再负责 workspace 切换。
- 不再调用 `/api/workspace/active`。
- 不显示 replay/source run/agent ask 入口。
- 不显示 Claude/Codex local sessions 和 resume command。
- 不再展示指向 `<cwd>/.env` 的本地配置提示；SDK 接入只展示 server endpoint + `RAINDROP_WRITE_KEY`。

### 新 Workspace Switcher

在主导航中新增远端 workspace switcher：

- 显示当前 workspace 名称。
- 支持切换 workspace。
- 支持创建 workspace。
- 空状态说明当前 workspace 尚无 traces。
- workspace id 写入 localStorage。
- 切换后刷新所有 trace/saved/annotation query。
- WebSocket 发送 `workspace_select`。

### Write Key 管理

在 Settings 或 workspace menu 中提供：

- 当前 workspace 的 key 列表。
- 创建 key。
- 创建后一次性展示 raw key。
- 复制 `RAINDROP_WRITE_KEY=...`。
- revoke key，带破坏性确认。
- key 只显示 label、prefix、suffix、created_at、last_used_at、revoked_at。

### PASSWORD Gate

在 React app 顶层增加 auth gate：

- `GET /api/auth/status`
- 未配置 PASSWORD：直接进入应用。
- 配置但未登录：只显示登录页。
- 登录成功后加载 workspaces。
- 登录失败显示明确错误。

## 迁移策略

旧数据进入默认 workspace：

1. 创建 `workspaces`。
2. 插入默认 workspace：
   - id 可用固定值或生成 UUID。
   - name 建议 `Default`。
   - `is_default = 1`。
3. 创建 `workspace_write_keys`。
4. 给 trace-derived 表增加 `workspace_id`。
5. 将旧数据全部回填到 default workspace。
6. 重建 `runs_with_hints`。
7. 不迁移本地 `active-workspace.json` 到 workspace。

本地 workspace 状态迁移：

- `~/.raindrop/active-workspace.json` 不再作为 workspace 来源。
- server mode 下禁用本地 agent/project 功能，不做 project context 迁移。
- `<cwd>/.raindrop/agents.yaml`、`~/.raindrop/replay-projects.json` 不自动迁移为 workspace。
- `.env`、Claude/Codex sessions、install registry、logs、pid/port 文件不迁移。
- 旧 SQLite 中的 `sessions/messages` 需要产品确认：如果它们代表 Workshop 自己的远端聊天数据，则迁入默认 workspace；如果它们只是本地 agent session 镜像，则不随 workspace 自动迁移。

## 实施 Plan

拆成 5 个可独立开发和验收的功能点。每个功能点内部仍按 RED -> GREEN -> REFACTOR 执行；功能点之间按依赖推进，不再拆成过细的 10 个单元。

### 功能点 1：服务器端运行模式和本地-only 功能禁用

目标：

- 引入 `RAINDROP_WORKSHOP_MODE=server`。
- server mode 下禁用 agent replay、本地 agent ask、Claude/Codex local sessions、cwd workspace API。
- 不删除旧代码；local mode 保留旧能力作为本地开发/回滚路径。
- 冻结迁移白名单，明确本地路径、命令、日志、`.env`、session 文件不进入服务端。

RED：

- `RAINDROP_WORKSHOP_MODE=server` 下，`/api/workspace/active`、`/api/workspace/registered`、replay、agent ask、local session loadout 返回 `404 feature_disabled`。
- server mode 下，`raindrop workshop` 不再自动把 cwd 注册为 workspace。
- server mode 下，前端不渲染 cwd workspace 下拉、replay/source run、agent ask、local sessions、resume command。
- server mode 下不会读取 `<cwd>/.raindrop/agents.yaml`、`~/.raindrop/replay-projects.json`、`~/.claude`、`~/.codex`。
- local mode 下现有本地 agent/replay 测试保持通过。

GREEN：

- 新增 mode/config helper：`server` / `local`。
- 给本地-only routes、WebSocket message、前端入口加 feature-disabled guard。
- 把迁移逻辑限制为 SQLite 产品数据，不读取本地 runtime/config/session 文件。

验收：

- 服务器端运行时，用户看不到也调不到本地 agent/replay 能力。
- 旧代码未删除，local mode 可继续运行。
- 没有秘密、本地路径、shell command、运行时日志进入服务端 workspace。

依赖：无，可最先做。

### 功能点 2：PASSWORD 保护

目标：

- 为远端 Workshop UI/API/WS 增加 PASSWORD 登录保护。
- PASSWORD 来自配置文件，不进入数据库。
- ingestion `/v1/*` 不走 PASSWORD，仍由 write key 保护。

RED：

- 配置 PASSWORD 后，未登录访问 UI-backed `/api/*` 返回 401。
- 未登录 WebSocket 握手失败。
- `/health`、`/api/auth/*` 可访问。
- `/v1/*` 不要求 PASSWORD。
- DB 中搜索不到 PASSWORD 明文或 hash 字段。

GREEN：

- 新增 config loader，读取 `RAINDROP_WORKSHOP_CONFIG`。
- 新增 signed HTTP-only cookie auth。
- 新增 `/api/auth/status`、`/api/auth/login`、`/api/auth/logout`。
- 前端增加 Auth Gate。

验收：

- 配置 PASSWORD 后，未登录不能进入 UI，也不能调用 UI-backed API/WS。
- 登录后可正常使用现有页面。
- PASSWORD 修改后旧 cookie 失效。
- PASSWORD 不进入数据库。

依赖：功能点 1 可先做，但不是强依赖。

### 功能点 3：Workspace 基线、数据模型和 UI 切换

目标：

- 建立服务端一等 `workspaces`。
- 旧 SQLite 产品数据进入默认 workspace。
- 前端通过 workspace switcher 切换，不再依赖 cwd。

RED：

- 新安装启动时必须存在默认 workspace。
- 旧 DB migration 后，历史 runs/saved/annotations 在默认 workspace 可见。
- UI 不再调用 `/api/workspace/active` 获取产品 workspace。
- workspace switcher 使用 `/api/workspaces`，且选择写入浏览器本地状态。

GREEN：

- 新增 `workspaces` 表、service、CRUD API。
- 给 trace-derived 表增加 `workspace_id`，重建 `runs_with_hints`。
- 实现默认 workspace 创建和旧数据回填。
- 前端新增 workspace switcher，并在 API wrapper 中带 `X-Raindrop-Workspace-Id`。

验收：

- 用户可以创建、重命名、归档、切换 workspace。
- workspace 与本地目录无关。
- 旧数据升级后在默认 workspace 中可见。
- 当前浏览器切换 workspace 不影响其他浏览器的 active workspace。

依赖：功能点 1 建议先做，避免 cwd 逻辑继续污染 workspace 语义。

### 功能点 4：Write Key 管理和 Ingestion 归属

目标：

- 每个 workspace 可以创建多个 write key。
- SDK 通过 `RAINDROP_WRITE_KEY` 写入 key 所属 workspace。
- raw key 只展示一次，数据库只保存 hash/prefix/suffix。

RED：

- 创建 key 后 raw key 只在创建响应出现一次。
- list keys 不返回 raw key。
- revoked key 不可写入。
- missing/invalid key 调用 `/v1/*` 返回 401。
- workspace A 的 key 写入 A；workspace B 的 key 写入 B；UI 当前选择不影响 ingestion 归属。

GREEN：

- 新增 `workspace_write_keys` 表和 key service。
- 新增 `/api/workspaces/:workspaceId/write-keys` list/create/revoke。
- ingestion middleware resolve write key 到 `workspace_id`。
- 所有 ingestion 写入 helper 接收 `workspace_id`。
- 前端新增 key 管理 UI 和复制 `RAINDROP_WRITE_KEY`。

验收：

- 每个 workspace 可管理多把 write key。
- SDK 设置 `RAINDROP_WRITE_KEY` 后，trace 进入该 key 所属 workspace。
- invalid/revoked key 被拒绝。
- raw key 不会落库。

依赖：功能点 3。

### 功能点 5：Workspace 隔离收口

目标：

- 所有读取、搜索、保存项、标注、实时更新、Raw SQL/MCP 都按 workspace 隔离。
- direct URL、低层查询、WebSocket 都不能绕过隔离。
- 文档和 examples 更新到服务器端模式。

RED：

- run list/detail/search/span/live/saved/annotation 跨 workspace 不可见。
- direct URL 访问其他 workspace trace 返回 404。
- `clear`、delete、annotation mutation 只影响当前 workspace。
- 两个浏览器选择不同 workspace 时，A 的 trace/live/annotation 更新不推给 B。
- `/api/traces/query` 和 MCP `query_traces` 只能看到当前 workspace；直接访问 protected tables 被拒绝。
- README/examples 不再把本地 cwd workspace 描述为产品 workspace。

GREEN：

- DB helper 和 API handler 全部显式接收/解析 workspace。
- Raw SQL 通过 workspace-scoped CTE 包装。
- WebSocket client state 增加 workspaceId，并按 workspace broadcast。
- MCP trace tools 增加 workspace 上下文。
- 更新 README、examples、setup 文案，明确 server mode 下 agent replay/local sessions 暂不可用。

验收：

- UI/API/搜索/详情/保存项/标注/realtime 全部按 workspace 隔离。
- direct URL 和 Raw SQL/MCP 不能泄露其他 workspace 数据。
- 用户能完成端到端流程：创建 workspace -> 创建 write key -> SDK 设置 `RAINDROP_WRITE_KEY` -> trace 出现在对应 workspace -> 切换 workspace 后不可见。

依赖：功能点 3 和功能点 4。

## 风险

- 这是一次方向性变化，不再是最小复用本地 cwd 的方案；需要明确接受移除旧本地 workspace 语义。
- 现有 agent chat/replay 强依赖 cwd；本期服务器端模式选择禁用而不是删除，风险在于需要完整隐藏 UI、API、WS 三个入口，避免半残留。
- 最大数据边界风险是误把本地 `.env`、Claude/Codex session、shell command、cwd 当成 workspace 数据上传；功能点 1 必须先冻结迁移白名单。
- 远端服务不能依赖 loopback 安全边界，PASSWORD 和 write key 必须先落地。
- per-client workspace 会改变当前全局 `workspace_changed` 模型，前端缓存和 WebSocket 都要跟着改。
- `spans` 不加 workspace_id 依赖 run id 全局唯一；如需跨 workspace 同 trace id，需要后续 run_uid 迁移。

## 最终验收

- workspace 可在 UI 创建、重命名、归档、切换，且不依赖本地目录。
- `RAINDROP_WORKSHOP_MODE=server` 下，本地 agent replay、agent ask、Claude/Codex local sessions、cwd workspace API 全部禁用，且前端入口不可见。
- local mode 下旧代码未删除，可作为本地开发/回滚路径保留。
- 每个 workspace 可创建多个 write key。
- SDK 设置 `RAINDROP_WRITE_KEY` 后 trace 进入 key 所属 workspace。
- invalid/revoked key 被拒绝。
- UI/API/搜索/详情/保存项/标注/realtime 全部按 workspace 隔离。
- direct URL 不能泄露其他 workspace 的 trace。
- 旧数据升级后进入默认 workspace。
- 配置 PASSWORD 后，未登录不能访问 UI/API/WS。
- PASSWORD 不进入数据库。
