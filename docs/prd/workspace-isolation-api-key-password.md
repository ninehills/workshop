# PRD：Workspace 隔离、写入 Key 与 PASSWORD 保护

## 背景

Raindrop Workshop 当前以一个共享的本地视图展示 trace。对于同时运行多个 agent、项目或环境的团队和高级用户来说，不同来源的 trace 混在一起会影响排查效率，也会让在线服务场景下的数据边界变得不清晰。随着 Workshop 从本地工具转向在线服务，用户还需要在任何浏览器访问 Workshop UI 内容之前，先通过一个简单的访问保护。

本文档中的「workspace」指 Workshop 内部的 trace 隔离空间。它不同于本地项目目录，但 UI 可以在必要时帮助用户理解二者的关系。

## 目标

1. 用户可以创建并切换多个 Workshop workspace。
2. 不同 workspace 之间的 trace 资源彼此隔离。
3. 每个 workspace 可以创建多个写入 key，用作 Raindrop SDK 客户端中的 `RAINDROP_WRITE_KEY`。
4. 上报 trace 时，系统根据提交的写入 key 将 trace 归属到对应 workspace。
5. Workshop UI 只展示当前选中 workspace 下的 trace 和相关资源。
6. Workshop UI 始终由配置文件中的 `PASSWORD` 保护，密码不存入数据库。

## 非目标

1. 不做基于角色的权限控制、用户账号、邀请或按用户区分权限。
2. 不做多认证用户之间的 workspace 共享。
3. 不做计费、配额、用量限制或 key 限流。
4. 不做云端组织管理。
5. 不要求把既有 trace 迁移到多个不同 workspace；既有数据只需进入默认 workspace。
6. 不做只读、只写、管理员等细粒度权限。

## 目标用户

- 同时运行多个项目或环境 trace 的 Workshop 用户。
- 希望为不同 SDK 集成分配不同写入 key 的开发者。
- 访问在线 Workshop 实例、但不希望实例被未授权浏览器直接打开的团队成员。

## 用户故事

1. 作为 Workshop 用户，我希望创建 workspace，以便将某个项目或环境的 trace 与其他来源分开。
2. 作为 Workshop 用户，我希望在一个 workspace 内创建多个写入 key，以便多个 SDK 客户端可以上报到同一个隔离空间。
3. 作为 SDK 使用者，我希望只配置 `RAINDROP_WRITE_KEY`，就能让 trace 自动进入正确 workspace，而不需要在 SDK 中额外选择 workspace。
4. 作为 Workshop 用户，我希望在 UI 中切换当前 workspace，以便只查看该 workspace 的 trace。
5. 作为 Workshop 用户，我希望 trace 列表、详情页、搜索、保存项、标注和实时更新都只显示当前 workspace 的数据。
6. 作为 Workshop 运营者，我希望 UI 受配置的 `PASSWORD` 保护，以便浏览器访问必须先输入正确密码。

## 功能需求

### Workspace 管理

1. 产品必须始终至少有一个可用 workspace。
2. workspace 必须有可读名称。
3. 用户必须能在 Workshop UI 中创建 workspace。
4. 用户必须能在 Workshop UI 中选择当前 workspace。
5. 当前 workspace 的选择状态必须在主导航或等价的持久控件中清晰可见。
6. 既有安装升级后必须仍然可用；既有数据进入默认 workspace。

### 写入 Key 管理

1. 每个 workspace 可以有零个或多个有效写入 key。
2. 用户可以为同一个 workspace 创建多个写入 key。
3. 用户可以通过显示名称或标签区分不同 key。
4. 用户可以撤销写入 key。
5. 创建 key 时，用户可以复制用于 `RAINDROP_WRITE_KEY` 的完整值。
6. 当完整 key 不再展示后，UI 仍必须允许用户通过标签和部分 key 值安全识别该 key。

### Trace 上报与隔离

1. 带有有效 `RAINDROP_WRITE_KEY` 的上报 trace 必须归属到拥有该 key 的 workspace。
2. 带有无效写入 key 的 trace 不得进入任何 workspace。
3. UI 切换当前 workspace 时，已归属的 trace 不得因此移动到其他 workspace。
4. 实时 trace 更新只应出现在正在查看该 trace 所属 workspace 的客户端中。
5. 搜索、run 列表、run 详情、保存的 run 或事件、标注、replay 相关 trace 视图，以及任何 trace 派生摘要，都必须按当前 workspace 限定范围。
6. 如果用户直接打开另一个 workspace 的 trace URL，在当前 workspace 不匹配时，UI 不得展示该 trace 内容。

### PASSWORD 保护

1. Workshop UI 必须在展示应用内容前要求用户输入密码。
2. 正确密码必须来自产品配置文件中的 `PASSWORD`，不得来自数据库状态。
3. 未输入正确密码的用户不得使用 UI 页面或 UI 背后的数据视图。
4. 用户输入正确密码后，可以访问所有 workspace 和所有 workspace 管理功能。
5. 密码验证通过后只有一种访问级别：完整权限。
6. 密码错误时，产品必须提供清晰的失败状态。
7. `PASSWORD` 缺失或为空时，不得静默放行并暴露 Workshop UI 内容。

## UX 需求

1. workspace 切换器必须清楚展示当前 workspace，同时不能过度占用 trace 调试流程的主要空间。
2. 空 workspace 状态必须说明：只有 SDK 使用该 workspace 的某个写入 key 上报后，trace 才会出现。
3. 创建写入 key 的流程必须引导用户复制并使用 `RAINDROP_WRITE_KEY`。
4. 撤销 key 必须清楚提示：仍在使用该 key 的客户端会受到影响。
5. 密码输入页必须是展示 Workshop 内容前的第一个有意义的 UI 屏幕。

## 验收标准

1. 给定一个全新安装，当用户打开 Workshop 时，用户可以访问或创建默认 workspace，并看到已有一个当前 workspace 被选中。
2. 给定两个 workspace 且各自拥有不同写入 key，当使用各自 key 上报 trace 时，每条 trace 只出现在拥有该 key 的 workspace 中。
3. 给定一个 workspace 拥有两个写入 key，当使用任一 key 上报 trace 时，两条 trace 都进入同一个 workspace。
4. 给定无效写入 key，当客户端上报 trace 时，该 trace 被拒绝，且不出现在任何 workspace 中。
5. 给定 workspace A 和 workspace B 都有 trace，当用户从 A 切换到 B 时，trace 列表、详情、搜索结果、实时更新、保存视图和标注都只反映 B 的数据。
6. 给定某条 trace 属于 workspace A，当 UI 当前处于 workspace B 且用户直接打开该 trace 时，UI 不展示该 trace 内容。
7. 给定配置了密码，当用户未完成验证就打开 Workshop UI 时，应用内容被阻止，直到用户输入正确密码。
8. 给定用户输入错误密码，当用户提交时，访问被拒绝，且用户看到清晰的失败提示。
9. 给定用户输入正确密码，当用户提交后，用户可以访问所有 workspace 和管理功能，且不需要额外权限确认。
10. 给定 `PASSWORD` 缺失或为空，当用户打开 Workshop UI 时，trace 和 workspace 内容不会被暴露。
11. 给定一个本功能上线前的既有 Workshop 数据库，当升级后产品启动时，既有 trace 仍能在默认 workspace 中看到。

## 成功指标

1. 用户可以在至少两个项目或环境之间隔离 trace，且没有跨 workspace 数据泄露。
2. 新 SDK 集成只需复制并配置 `RAINDROP_WRITE_KEY`，就能连接到目标 workspace。
3. 既有用户升级后不会失去对当前 trace 的访问。
4. 受密码保护的 Workshop 实例在验证成功前不会暴露应用内容。

## 本 PRD 已明确的产品决策

1. 密码验证通过后具备所有 workspace 的完整访问权限。
2. 写入 key 决定 trace 进入哪个 workspace；SDK 不需要单独选择 workspace。
3. 既有数据升级后进入默认 workspace。
4. 权限管理明确延后，不在本次范围内。
