# OnPush MCP 只读层与只读权限档实施报告

- 分支：`task/mcp-readonly`，基底 `origin/main@8e68521`
- 工作树：`/data/workspace/onpush-mcp-ro`
- 引擎与机器：Antigravity（`instabox-box1`）

## 盘点结论与缺口

1. **现有 MCP 工具与权限模型**
   - 改动前 `MCP_KEY_TIERS = ["push", "full"]`，SQLite 列 `mcp_keys.tier` 为普通 `text`（无 CHECK 约束，新增档位无需 D1 迁移）
   - `push` 档实有 3 个工具：`send_push`、`list_channels`、`list_monitors`（最小字段，不含 `targetId`/诊断/故障）
   - `full` 档实有 42 个工具，全部只读与写工具均挂在 `full` 档下，缺少独立只读权限档
2. **追踪只读缺口**
   - `list_followings` 缺最近结果状态、失败原因/连续失败次数、下次检查时间与最新条目摘要
   - `following_items` 表有已见/已推历史记录，但无对应的最近记录分页查询工具
3. **通知历史只读缺口**
   - `list_push_history` 仅在 `full` 档开放，且不支持游标分页、按渠道筛选、`sourceOwner` 输出与可配置摘要截断
4. **状态与心跳只读缺口**
   - `get_status_page` 仅覆盖公开监控，缺少覆盖服务、全部监控、通知渠道、心跳与追踪的汇总状态查询
   - `list_heartbeats` / `get_heartbeat` 只返回原始表行，缺少按 `isActive` / `nextDueAt` / `lastPingAt` / `missedNotifiedAt` 计算出的状态与超时信息，且缺少专门的心跳状态查询工具

## 实现内容

### 1. 可复用权限与只读档层（面向 MCP 与未来 Portal 令牌）

- `lib/db/schema/mcp-keys.ts`：`MCP_KEY_TIERS` 扩展为 `["readonly", "push", "full"]`，无需数据库迁移
- `lib/access/tiers.ts`：定义统一的 `AccessTier` / `AccessScope`（`read:followings`、`read:push_history`、`read:status`、`read:monitors`、`read:heartbeats`、`read:channels`、`push:send`、`admin:write`）、`tierHasScope`、`assertTierScope`、`AccessDeniedError` 与 `verifyAccessToken`（复用 `verifyMcpKey` 并按所需 scope 硬校验），供 MCP 与将来 Portal 令牌直接复用；未自创任何 Portal HTTP 路径
- `lib/commands/binding.ts` 与 `lib/commands/engine.ts`：同步支持 `readonly` 档位（渠道绑定后仅允许只读指令，禁止推送、测试、静默、确认与全部写指令）

### 2. 可复用查询服务层（`lib/queries/`）

查询逻辑全部下沉至服务层，MCP 工具仅作参数校验、权限守卫与返回适配：

- `lib/queries/cursor.ts`：Web 标准 `encodeCursor` / `decodeCursor`（base64url JSON）与 `InvalidCursorError`
- `lib/queries/followings.ts`：
  - `queryFollowings` / `queryFollowingDetail`：补齐 `lastResult`（`ok` / `error` / `never`）、`consecutiveFailures`、`lastError`、`nextCheckAt`（活跃源按 `lastCheckedAt + checkIntervalMinutes` 推算，暂停/失效为 `null`）、`latestItem` 及 URL 凭据脱敏
  - `queryFollowingItems`：查询 `following_items` 最近记录，支持 `followingId`、`pushedOnly`、`limit`（1–100，默认 20）与 `cursor` 游标分页，返回 `{ items, nextCursor, hasMore }`，条目链接全部脱敏
- `lib/queries/push-history.ts`：
  - `queryPushHistory` / `truncatePushSummary`：支持 `sourceType`、`channel`（id 或名称）、`ok`、`limit`（1–200，默认 50）、`cursor` 游标分页（按 `(createdAt DESC, id DESC)` 稳定翻页）与 `summaryLength` 正文截断（默认 100，最大 200），输出 `sourceOwner`、`status`（`success` / `failed`）与逐通道结果；`includeClientMeta: false` 时隐藏 `ip` / `userAgent`
- `lib/queries/status.ts`：
  - `deriveHeartbeatStatus` / `queryHeartbeatsStatus` / `queryHeartbeatStatus` / `summarizeHeartbeats`：计算心跳状态（`ok` / `missed` / `pending` / `paused`）、`overdue` 与 `overdueSeconds`
  - `queryMonitorsStatus` / `queryMonitorDetail`：按 `minimal`（`push` 档）/ `readonly`（不含 `targetId`）/ `full`（完整）三级输出
  - `queryChannelsStatus`：复用 `buildChannelStatus`、`getChannelMutes`、`getMuteUntil`、`getLastPushMap`、`getLastInboundMap` 输出脱敏渠道状态（不含任何 secret/token/webhook/chatId）
  - `queryStatusSummary`：汇总服务版本、全局静默、监控、渠道、心跳与追踪状态及总体健康度 `overall`

### 3. MCP 适配器与双重硬校验

- `lib/mcp/guard.ts`：`guardScope(ctx, scope, handler)` 在调用时做二次权限硬校验，无权直接返回 `isError: true`
- `lib/mcp/tools.ts` 与 `lib/mcp/tools/*.ts`：
  - `readonly` 档（12 工具）：`list_channels`、`list_monitors`、`get_monitor_status`、`list_heartbeats`、`get_heartbeat`、`get_heartbeat_status`、`list_followings`、`get_following`、`list_following_items`、`list_push_history`、`get_status_summary`、`get_status_page`；不注册任何推送、写操作、主动探活或接口/计划/集成工具，且不暴露 `targetId`、`ip`、`userAgent`
  - `push` 档（3 工具）：保持 `send_push`、`list_channels`、`list_monitors`（最小字段）零行为变更
  - `full` 档（45 工具）：完整包含 `readonly` 与 `push` 全部工具及所有既有管理工具

### 4. 控制台选项与文档（不改 UI 样子）

- `app/(console)/mcp-keys/mcp-keys-table.tsx`、`mcp-keys-dialogs.tsx`、`page.tsx`：在既有档位映射、下拉选项与说明文案中补入 `readonly`，未改布局与视觉样式
- `docs/mcp.md`：补充三档权限模型、可复用查询服务层、全量工具清单、分页游标与脱敏约定

## 验证结果

- `npx tsc --noEmit`：0 错误
- `pnpm test`（`vitest run`）：86 个测试文件、963 个用例全量通过
  - `tests/mcp-tiers.test.ts`：覆盖 `readonly`（12）/ `push`（3）/ `full`（45）三档注册隔离
  - `tests/mcp-readonly.test.ts`（13 个用例）：覆盖可复用 scope 与 `verifyAccessToken`、渠道绑定指令只读隔离、`guardScope` 运行时拦截、Streamable HTTP JSON-RPC `tools/list` 与 `tools/call` 协议级权限隔离、追踪状态/脱敏/游标分页、通知历史游标分页/渠道筛选/正文截断、心跳状态推导、汇总状态脱敏与空结果边界
  - `tests/mcp-channel-update.test.ts`：补齐 `McpContext` 的 `tier: "full"` 夹具
- `pnpm build`：通过（路由表含 `/mcp`、`/mcp-keys` 等全部路由）
- `eslint`（所有改动与新增文件）：0 错误、0 警告

## 待协调员合入与部署后执行

本线未合 `main`、未部署、未改动生产数据，报告与日志不含任何密钥值：

1. 将 `task/mcp-readonly` 合并至 `main` 并部署（部署成功后按 `27.01.02.x` 打 tag）
2. 在生产控制台 `/mcp-keys` 新建 `readonly` 档密钥（备注名「聚合主页」），或以管理员会话调用 `POST /api/mcp-keys`（`{"name":"聚合主页","tier":"readonly"}`），将密钥写入受限 secrets 文件（权限 `600`），仅汇报存放路径与备注名
3. 用新只读密钥对生产 `/mcp` 实测 `tools/list`（应返回 12 个只读工具）、逐个调用 `list_followings` / `list_following_items` / `list_push_history` / `get_status_summary` / `get_heartbeat_status` 核对生产数据，并验证调用 `send_push` 与任意写工具均被拒绝

DONE
