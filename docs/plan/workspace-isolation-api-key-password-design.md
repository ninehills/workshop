# 详细设计：Workspace 隔离、写入 Key 与 PASSWORD 保护

## 输入文档

- PRD：`docs/prd/workspace-isolation-api-key-password.md`
- 当前工作分支：`feature/workspace`

## 设计目标

本设计将 Workshop 从单一 trace 空间扩展为多 workspace trace 空间，并用 workspace 绑定的写入 key 决定 trace 归属。前端在通过 `PASSWORD` 验证前不得展示 Workshop UI 内容；验证通过后，用户具备全部 workspace 的完整访问权限。

本设计不引入用户体系、角色权限、组织模型、计费、配额或 key 限流。

## 当前系统快照

Workshop 当前是 Bun + Express 后端、SQLite + Drizzle 数据层、React + Vite 前端。

关键现状：

1. trace 数据表包括 `runs`、`spans`、`live_events`。
2. trace 衍生资源包括 `saved_run_cache`、`saved_events`、`saved_folders`、`annotations`。
3. 上报入口集中在 `src/server.ts` 的 `/v1/traces`、`/v1/otel/v1/traces`、`/otel/v1/traces`、`/v1/live`、`/v1/events/track_partial`。
4. UI 读取入口集中在 `/api/runs`、`/api/runs/detail/:id`、`/api/runs/:id/*`、`/api/saved-runs/*`、`/api/annotations`、`/api/traces/query`。
5. 现有 `active-workspace.ts` 记录的是本地项目目录，不是 PRD 中的 trace 隔离 workspace。新设计必须避免混淆这两个概念。

## 命名约定

- `trace workspace`：本次新增的 Workshop 数据隔离空间，本文简称 workspace。
- `active project cwd`：现有 `active-workspace.ts` 管理的本地 agent 项目目录。
- `write key`：workspace 下的写入凭证，对应 SDK 中的 `RAINDROP_WRITE_KEY`。
- `PASSWORD`：Workshop UI 访问密码，来自配置文件，不进入数据库。

## 总体架构

```text
SDK / Example App
  │ RAINDROP_WRITE_KEY
  ▼
Express ingest routes
  │ validate write key
  ▼
workspace resolver
  │ workspace_id
  ▼
SQLite trace tables
  │ workspace-scoped REST reads
  ▼
React Workshop UI
  │ active workspace selection
  ▼
Run list / detail / search / saved / annotations
```

PASSWORD 保护在 UI 和 API 层同时生效：

```text
Browser
  │ unauthenticated request
  ▼
auth middleware
  ├─ UI shell / protected API：要求 password session
  └─ ingest routes：不要求 password session，但要求 RAINDROP_WRITE_KEY
```

## 数据模型

### 新增表：`workspaces`

| 字段 | 类型 | 约束 | 说明 |
| --- | --- | --- | --- |
| `id` | text | primary key | workspace id，建议使用 `ws_` 前缀随机 id |
| `name` | text | not null | UI 展示名称 |
| `created_at` | integer | not null | 创建时间 |
| `updated_at` | integer | not null | 更新时间 |

索引：

- `idx_workspaces_created_at`：按创建时间稳定排序。

### 新增表：`workspace_write_keys`

| 字段 | 类型 | 约束 | 说明 |
| --- | --- | --- | --- |
| `id` | text | primary key | key 记录 id，建议使用 `wk_` 前缀随机 id |
| `workspace_id` | text | not null, references `workspaces.id` | 所属 workspace |
| `label` | text | not null | UI 展示标签 |
| `key_hash` | text | not null, unique | 写入 key 的 SHA-256 hash |
| `key_prefix` | text | not null | UI 安全识别用前缀 |
| `key_suffix` | text | not null | UI 安全识别用后缀 |
| `revoked_at` | integer | nullable | 非空表示已撤销 |
| `created_at` | integer | not null | 创建时间 |
| `last_used_at` | integer | nullable | 最近一次成功上报时间 |

索引：

- `idx_write_keys_hash`：按 hash 查找 key。
- `idx_write_keys_workspace`：按 workspace 列出 key。
- `idx_write_keys_active`：查询未撤销 key。

安全决策：

1. 完整 write key 只在创建接口响应中返回一次。
2. 数据库不保存完整 write key，只保存 `key_hash`、`key_prefix`、`key_suffix`。
3. UI 列表只展示 label、prefix、suffix、创建时间、最近使用时间和撤销状态。

### 既有表新增字段

以下表新增 `workspace_id text not null`：

- `runs`
- `live_events`
- `saved_run_cache`
- `saved_events`
- `saved_folders`
- `annotations`

`spans` 不单独存 `workspace_id`，继续通过 `run_id -> runs.id` 归属 workspace。这样可以减少重复字段和跨表不一致风险。

新增索引：

- `idx_runs_workspace_last_updated`：`runs(workspace_id, last_updated_at desc)`
- `idx_runs_workspace_event_id`：`runs(workspace_id, event_id)`，仅 `event_id IS NOT NULL`
- `idx_live_events_workspace_trace`：`live_events(workspace_id, trace_id, timestamp)`
- `idx_saved_events_workspace_saved_at`：`saved_events(workspace_id, saved_at desc)`
- `idx_saved_folders_workspace`：`saved_folders(workspace_id, name)` 唯一
- `idx_annotations_workspace_run`：`annotations(workspace_id, run_id)`

注意：`saved_folders.name` 当前是主键。迁移后需要改为按 workspace 复合唯一，避免不同 workspace 不能使用同名文件夹。

## 数据迁移

迁移必须满足既有用户升级后仍可看到 trace。

步骤：

1. 创建默认 workspace，名称为 `Default`。
2. 给所有既有 `runs`、`live_events`、`saved_run_cache`、`saved_events`、`saved_folders`、`annotations` 填充默认 workspace id。
3. 保持 `spans` 不变，因为它们通过 `run_id` 关联到 `runs`。
4. 重建需要复合唯一约束的表，特别是 `saved_folders`。
5. 更新 `runs_with_hints` view，使其中的 `live_event_count` 仍通过同 workspace 的 `live_events` 统计。

迁移后系统必须至少有一个 workspace。启动时如果发现 `workspaces` 为空，必须创建默认 workspace；这用于兜底异常迁移或测试数据库。

## 写入 Key 设计

### key 格式

建议生成格式：

```text
rwk_<base64url-random-32-bytes>
```

要求：

1. 随机部分来自密码学安全随机数。
2. key 总长度足以避免暴力猜测。
3. 只在创建响应中返回完整值。

### key 提取规则

后端上报入口从请求中提取 write key，优先级如下：

1. `Authorization: Bearer <key>`
2. `x-raindrop-write-key: <key>`
3. `write_key` JSON 字段，仅用于兼容非标准本地调用

如果请求属于 trace ingest 路由但没有 write key：

- 在线服务模式下返回 `401`。
- 本地开发兼容模式只能在显式配置允许时启用，并且必须把 trace 写入默认 workspace。该兼容模式不作为线上默认行为。

### key 校验规则

1. 对提交的 key 计算 SHA-256 hash。
2. 查询未撤销的 `workspace_write_keys.key_hash`。
3. 找不到时返回 `401`，不得写入任何 workspace。
4. 找到后在请求上下文中记录 `workspace_id`，后续所有 upsert/insert 都使用该 workspace。
5. 成功上报后更新 `last_used_at`。

## PASSWORD 配置与验证

### 配置来源

新增配置文件：

```text
~/.raindrop/workshop.config.json
```

格式：

```json
{
  "PASSWORD": "change-me"
}
```

允许通过 `RAINDROP_WORKSHOP_CONFIG` 指定配置文件路径。`PASSWORD` 不写入数据库，不通过 UI 修改。

### 缺失配置行为

如果配置文件不存在、无法读取、`PASSWORD` 缺失或为空：

1. 后端不返回 Workshop 应用内容。
2. 受保护 API 返回 `503` 和明确错误：`PASSWORD is not configured`。
3. UI 只能展示最小错误页，提示需要配置 `PASSWORD` 后重启 Workshop。
4. ingest 路由仍按 write key 校验，不依赖 UI password session。

这样满足 PRD 中“缺失或为空时不得静默放行”的要求。

### 会话模型

使用 HTTP-only cookie 保存验证状态：

- cookie 名称：`rd_workshop_auth`
- cookie 内容：签名 session token
- 签名密钥：启动时从配置派生或随机生成；随机生成时重启后现有 session 失效
- 过期时间：默认 12 小时
- SameSite：`Lax`
- Secure：当请求为 HTTPS 时启用

后端新增接口：

- `POST /api/auth/login`：提交 `{ password }`，正确则设置 cookie。
- `POST /api/auth/logout`：清除 cookie。
- `GET /api/auth/session`：返回 `{ authenticated: boolean }`。

密码比较必须使用常量时间比较，避免长度和前缀泄漏。

### 受保护范围

需要 password session 的范围：

- 所有 UI 页面和静态 app shell。
- 所有 `/api/*` 读写接口。
- WebSocket `/ws`。

例外：

- `POST /api/auth/login`
- `GET /api/auth/session`
- `POST /v1/*` ingest 路由，但这些路由必须校验 `RAINDROP_WRITE_KEY`
- `/health`

## 后端 API 设计

### Workspace API

新增：

- `GET /api/workspaces`
  - 返回当前用户可见的所有 workspace。
  - 响应：`{ workspaces: Workspace[], active_workspace_id: string }`

- `POST /api/workspaces`
  - 请求：`{ name: string }`
  - 创建 workspace。
  - 响应：`{ workspace: Workspace }`

- `POST /api/workspaces/active`
  - 请求：`{ workspace_id: string }`
  - 设置当前 UI session 的 active workspace。
  - 响应：`{ active_workspace_id: string }`

保留但改名区分：

- 现有 `/api/workspace/active` 和 `/api/workspace/registered` 语义是 active project cwd。建议后续迁移为 `/api/project-workspace/*`，本次先不强制改名，但设计文档和实现中必须明确它不是 trace workspace。

### Write Key API

新增：

- `GET /api/workspaces/:workspaceId/write-keys`
  - 列出 key 元数据，不返回完整 key。

- `POST /api/workspaces/:workspaceId/write-keys`
  - 请求：`{ label: string }`
  - 响应：`{ key: { id, label, key_prefix, key_suffix, created_at }, secret: string }`
  - `secret` 只出现一次。

- `DELETE /api/workspaces/:workspaceId/write-keys/:keyId`
  - 将 `revoked_at` 置为当前时间。
  - 响应：`{ ok: true }`

### Trace 读接口改造

所有 trace 读接口必须从 active trace workspace 获取 `workspace_id`，并传给数据层：

- `/api/runs`
- `/api/runs/active`
- `/api/runs/detail/:id`
- `/api/runs/:id/outline`
- `/api/runs/:id/spans`
- `/api/runs/:id/search`
- `/api/runs/:id/events`
- `/api/convo/:convoId`
- `/api/traces/query`
- `/api/ui/viewing`
- `/api/agent-ui/commands`
- `/api/replay/context`
- `/api/replay`
- `/api/import-run`
- `/api/summarize`
- `/api/agents/ask`

规则：

1. 查询列表时只返回当前 workspace 数据。
2. 查询详情时，如果 `run_id` 不属于当前 workspace，返回 `404`，不得暴露 trace 内容。
3. 删除、clear、annotation、saved 操作只能作用于当前 workspace。
4. `/api/traces/query` 必须把 raw SQL 包在 workspace 限定中，或者只允许读取带 workspace 过滤的安全 view，不能让用户手写 SQL 绕过 workspace。

### Trace 写接口改造

以下写入口必须带入 `workspace_id`：

- OTLP ingest：`/v1/traces`、`/v1/otel/v1/traces`、`/otel/v1/traces`
- live event：`/v1/live`
- partial event：`/v1/events/track_partial`
- import run：`/api/import-run`
- demo traces：`/api/demo-traces/replay`

线上 ingest 入口根据 write key 决定 workspace。UI 内部导入和 demo trace 使用当前 active workspace。

## WebSocket 设计

当前 `broadcast(event, data)` 会发给所有连接。需要按 workspace 隔离：

1. WebSocket 连接建立后绑定当前 active workspace。
2. 前端切换 active workspace 后，服务端广播 `workspace_changed`，客户端重新拉取数据并更新 ws 绑定。
3. trace 相关事件必须带 `workspace_id`：
   - `spans`
   - `live`
   - `clear`
   - `annotation`
4. 服务端只向绑定同一 workspace 的连接广播对应事件。
5. 非 trace 事件继续全局广播，例如 agent provider、agent loadout、ask-user-question，但如果事件包含 run_id，也要按 workspace 校验。

## 前端设计

### 应用入口

在 `app/src/router.tsx` 的 app layout 外层新增 auth gate：

1. 首次加载调用 `/api/auth/session`。
2. 未验证时只展示 password 页面。
3. 验证成功后渲染现有 `AppLayout`。
4. login 成功后拉取 workspace 列表和当前 active workspace。

### Workspace 切换器

当前 `ConnectionIndicator` 已有本地项目目录切换 UI。新 workspace 切换器不应复用该语义，避免把 trace workspace 和项目 cwd 混在一起。

推荐位置：

- `NavSidebar` 顶部 logo 下方或 footer 上方。

功能：

1. 显示当前 workspace 名称。
2. 下拉列出所有 workspace。
3. 支持创建 workspace。
4. 支持进入 key 管理入口。
5. 切换 workspace 后：
   - 清空当前 run 选择或跳转到 `/runs`
   - 重新拉取 runs、saved、annotations
   - 关闭不属于新 workspace 的 detail 视图

### Write Key 管理 UI

放在 Settings 页或 workspace 切换器下的管理面板。

必须支持：

1. 查看当前 workspace 的 key 列表。
2. 创建 key，并在创建完成后展示一次完整 `RAINDROP_WRITE_KEY`。
3. 复制 key。
4. 撤销 key，撤销前提示仍在使用该 key 的客户端会停止上报。
5. 空状态提示：使用该 workspace 的写入 key 上报后，trace 才会出现在该 workspace。

### 查询状态

React Query key 必须包含 `activeWorkspaceId`：

- `["runs", activeWorkspaceId]`
- `["run-detail", activeWorkspaceId, runId]`
- `["annotations", activeWorkspaceId, runId]`
- `["saved-runs", activeWorkspaceId]`

这样可以避免切换 workspace 后复用旧缓存。

## 数据层改造

数据层应集中增加 workspace-aware 方法，避免每个 route 手写条件。

建议改造：

1. `upsertRun(run)` 增加 `workspace_id` 必填参数。
2. `insertSpan(span)` 保持通过 `run_id` 归属，不额外增加 workspace 参数。
3. `upsertLiveEvent(event)` 增加 `workspace_id` 必填参数。
4. `getRuns(limit)` 改为 `getRuns(workspaceId, limit)`。
5. `getRunWithSpans(runId)` 改为 `getRunWithSpans(workspaceId, runId)`。
6. `getRunById`、`getRunsByConvoId`、`getMostRecentlyTouchedRun`、`getRunOutline`、`listSpansFiltered`、`searchRun`、`tailLiveEvents` 全部增加 `workspaceId`。
7. saved 和 annotations 相关函数全部增加 `workspaceId`。
8. `clearAll()` 改为 `clearWorkspace(workspaceId)`；如需全库清理，另设内部函数，不暴露给普通 UI。

## 实施顺序

### 第一阶段：数据模型与默认 workspace

可独立合并。完成后单 workspace 行为保持不变。

目标：

1. 新增 workspace 和 write key 表。
2. 既有表加 `workspace_id`。
3. 迁移既有数据到默认 workspace。
4. 数据层读写方法全部接受 workspaceId。
5. UI 仍默认使用默认 workspace。

验证：

- 既有 seeded trace 测试继续通过。
- 升级路径 smoke test 能看到既有 trace。

### 第二阶段：write key 路由 ingest

可独立合并。完成后 SDK 可以通过不同 key 写入不同 workspace。

目标：

1. 增加 write key 创建、列表、撤销 API。
2. ingest 路由校验 `RAINDROP_WRITE_KEY`。
3. 上报成功后 trace 进入 key 所属 workspace。
4. 无效 key 返回 `401`。

验证：

- 两个 workspace + 两个 key 上报后数据互不泄漏。
- 一个 workspace 两个 key 上报后数据进入同一 workspace。
- 无效 key 不写入任何表。

### 第三阶段：前端 workspace 切换与资源隔离

可独立合并。完成后 UI 能创建、切换 workspace，并只看当前 workspace 数据。

目标：

1. 前端增加 workspace store/hook。
2. 新增 workspace 切换器。
3. Settings 或管理面板增加 write key 管理。
4. 所有 run、detail、saved、annotations、search 查询绑定 active workspace。
5. WebSocket 事件按 workspace 过滤。

验证：

- 切换 workspace 后列表、详情、搜索、保存项、标注都随 workspace 变化。
- 直接打开其他 workspace 的 run URL 返回空状态或 404，不显示内容。
- live trace 只出现在对应 workspace。

### 第四阶段：PASSWORD 保护

可独立合并。完成后 Workshop UI 受配置文件密码保护。

目标：

1. 增加 `~/.raindrop/workshop.config.json` 读取。
2. 增加 `/api/auth/login`、`/api/auth/logout`、`/api/auth/session`。
3. UI 增加 password gate。
4. 保护 app shell、API 和 WebSocket。
5. `PASSWORD` 缺失或为空时不暴露 UI 内容。

验证：

- 未登录打开 UI 只看到 password 页面。
- 错误密码显示错误。
- 正确密码可访问所有 workspace。
- `PASSWORD` 缺失或为空时不显示 trace/workspace 内容。

## 文件级改动清单

后端：

- `src/db/schema.ts`：新增表和 workspace 字段。
- `drizzle/*`、`drizzle/meta/*`：新增迁移。
- `src/db.ts`：workspace-aware 数据访问。
- `src/server.ts`：auth middleware、workspace API、write key API、ingest workspace resolver、workspace-scoped routes、workspace-scoped broadcast。
- 新增 `src/workspaces.ts`：workspace 和 write key 领域逻辑。
- 新增 `src/workshop-config.ts`：读取 `~/.raindrop/workshop.config.json` 和 `RAINDROP_WORKSHOP_CONFIG`。
- 新增 `src/auth.ts`：password session、cookie、常量时间比较。

前端：

- `app/src/router.tsx`：auth gate。
- 新增 `app/src/api/auth.ts`。
- 新增 `app/src/api/workspaces.ts`。
- 新增 `app/src/hooks/use-workspaces.ts`。
- 新增 `app/src/components/PasswordGate.tsx`。
- 新增 `app/src/components/WorkspaceSwitcher.tsx`。
- 修改 `app/src/components/NavSidebar.tsx`：放置 workspace switcher。
- 修改 `app/src/pages/SettingsPage.tsx`：write key 管理入口。
- 修改 `app/src/api/runs.ts`、`app/src/api/saved-runs.ts`、`app/src/api/annotations.ts`、`app/src/api/query-api.ts`：确保查询随 active workspace 刷新。
- 修改 `app/src/hooks/use-runs.ts`、`app/src/hooks/use-annotations.ts`、`app/src/hooks/use-workshop-ws.ts`：workspace-aware cache 与 ws 处理。

测试：

- 新增后端测试覆盖 workspace 数据层、write key 校验和 password auth。
- 扩展 `app/tests-e2e/workshop-actions.spec.ts` 或新增 `workspace-isolation.spec.ts`。
- 扩展 `scripts/upgrade-path-smoke.sh` 覆盖默认 workspace 迁移。

## 验证命令

基础验证：

```bash
bun run build
bun test tests/
```

前端与端到端验证：

```bash
cd app
bun x playwright test workshop-actions.spec.ts
```

升级验证：

```bash
bash scripts/upgrade-path-smoke.sh
```

如果新增 workspace 专项 e2e 文件，使用：

```bash
cd app
bun x playwright test workspace-isolation.spec.ts
```

## QA 验收用例

1. 全新数据库启动后自动存在默认 workspace。
2. 既有数据库升级后，旧 trace 出现在默认 workspace。
3. 创建 workspace A、B，各创建一个 write key。
4. 使用 A key 上报 trace，只能在 A 看到。
5. 使用 B key 上报 trace，只能在 B 看到。
6. 同一 workspace 下两个 key 上报的 trace 都进入同一 workspace。
7. 使用无效 key 上报返回 `401`，数据库没有新增 run。
8. 切换 workspace 后，run 列表、详情、搜索、saved、annotations 不串数据。
9. 直接打开其他 workspace 的 run URL，不显示 trace 内容。
10. WebSocket live 更新只推送给对应 workspace。
11. 创建 key 后只展示一次完整值，刷新后只能看到 prefix/suffix。
12. 撤销 key 后，继续使用该 key 上报失败。
13. 未登录访问 UI，只能看到密码页。
14. 输入错误密码时显示错误。
15. 输入正确密码后可访问所有 workspace。
16. `PASSWORD` 缺失或为空时不暴露 Workshop UI 内容。

## 回滚策略

1. 阶段一迁移上线前必须备份 SQLite 文件。
2. 阶段一迁移后如需回滚代码，旧版本无法识别新增 schema；回滚必须同时恢复备份数据库。
3. 阶段二至四主要是行为改造，若需要回滚，可保留已迁移 schema，回滚应用代码并使用备份或兼容查询。
4. write key 明文无法从数据库恢复；用户只能重新创建 key。

## 主要风险与处理

1. `queryTraces` 是 raw SQL 入口，最容易绕过 workspace。处理方式：只暴露 workspace-scoped safe view 或由服务端强制包装 workspace 条件。
2. `saved_folders` 当前以 `name` 为主键，迁移时需要重建表，否则不同 workspace 无法使用同名 folder。
3. WebSocket 当前全量广播，必须改为 workspace 过滤，否则 live trace 会跨 workspace 泄漏。
4. 现有 active project cwd API 名称容易与 trace workspace 混淆，实现时必须在类型和 UI 文案中区分。
5. PASSWORD 缺失时不能用“开发默认放行”，否则违反 PRD。开发环境如需便利，必须显式写配置文件。

## 交付边界

本设计完成后，Developer 可以按四个阶段拆分实现；QA 可以按验收用例逐项验证。进入编码前，不需要重新决策 workspace 数据模型、key 安全策略、password session 方式或前端隔离范围。
