# OnPush MCP 接口与权限说明

OnPush 通过 Streamable HTTP 提供 MCP 服务，入口为 `POST /mcp`，请求头携带 `Authorization: Bearer <key>`，单请求体上限 1 MiB。

## 权限档位

权限模型统一定义在 `lib/access/tiers.ts`，由权限系统硬校验（按档位决定可见工具并在调用时二次核验），可复用到将来的 Portal 令牌鉴权：

| 档位 | 说明 | 工具数 |
| --- | --- | --- |
| `readonly` | 只读查询：追踪、通知历史、服务/监控/渠道/心跳状态，不可推送，不可执行任何写操作或触发探活，不返回密钥、凭据、推送目标 ID 与客户端 IP/UA | 12 |
| `push` | 推送与最小读取：可发送推送、列脱敏渠道、列最小监控字段，不暴露追踪/历史/写操作 | 3 |
| `full` | 全部管理能力：包含 `readonly` 与 `push` 全部工具及增删改、触发、测试与接口管理 | 45 |

## 可复用查询服务层

只读查询逻辑集中在 `lib/queries/`，MCP 工具只做参数校验、权限守卫与返回适配：

- `lib/queries/followings.ts`：`queryFollowings`、`queryFollowingDetail`、`queryFollowingItems`
- `lib/queries/push-history.ts`：`queryPushHistory`、`truncatePushSummary`
- `lib/queries/status.ts`：`queryStatusSummary`、`queryMonitorsStatus`、`queryMonitorDetail`、`queryHeartbeatsStatus`、`queryHeartbeatStatus`、`queryChannelsStatus`
- `lib/queries/cursor.ts`：通用不透明游标编解码（`encodeCursor` / `decodeCursor`）

## 工具清单

### `readonly` 档（12 个）

| 工具 | 分类 | 说明 |
| --- | --- | --- |
| `list_followings` | 追踪 | 列出追踪源及状态、最近检查、最近结果与失败原因、下次检查、最新条目、所挂通道，可选按 `status` 筛选 |
| `get_following` | 追踪 | 查询单个追踪详情（含最近结果、失败原因、下次检查、最新条目，URL 已脱敏） |
| `list_following_items` | 追踪 | 查询追踪最近已见/已推条目记录，支持 `followingId`、`pushedOnly`、`limit`（1-100，默认 20）与 `cursor` 游标分页 |
| `list_push_history` | 通知历史 | 查询通知推送历史，支持 `sourceType`、`channel`（id 或名称）、`ok`、`limit`（1-200，默认 50）、`cursor` 游标分页与 `summaryLength` 正文截断（默认 100，最大 200） |
| `get_status_summary` | 状态 | 汇总服务版本、全局静默、监控、通知渠道、心跳与追踪当前状态 |
| `get_status_page` | 状态 | 获取公开状态页数据（与 `/status` 同口径） |
| `list_monitors` | 监控 | 列出监控状态、24h 可用率、最近检查与进行中故障（`readonly` 不返回 `targetId`） |
| `get_monitor_status` | 监控 | 查询单个监控详情、24h/30d 可用率与最近 10 次检查记录（`readonly` 不返回 `targetId`） |
| `list_heartbeats` | 心跳 | 列出心跳及计算后的当前状态（`ok` / `missed` / `pending` / `paused`、`overdue`、`overdueSeconds`） |
| `get_heartbeat` | 心跳 | 查询单个心跳详情与当前状态 |
| `get_heartbeat_status` | 心跳 | 查询单个心跳状态（传 `heartbeatId`）或全部心跳状态汇总 |
| `list_channels` | 渠道 | 列出通知渠道配置（脱敏，不返回任何 secret/token/凭据，webhook 仅保留 origin） |

### `push` 档（3 个）

- `send_push`
- `list_channels`
- `list_monitors`（最小字段：仅名称、类型、状态、启停、间隔）

### `full` 档（45 个）

在 `readonly`（12 个）与 `push`（`send_push`）之上，补充以下管理与执行工具：

- 推送接口：`list_endpoints`、`get_endpoint`、`create_endpoint`、`update_endpoint`、`delete_endpoint`、`toggle_endpoint`
- 通知渠道：`create_channel`、`update_channel`、`delete_channel`、`test_channel`
- 监控：`create_monitor`、`update_monitor`、`delete_monitor`、`run_monitor`
- 心跳：`create_heartbeat`、`update_heartbeat`、`delete_heartbeat`
- 定时推送：`list_schedules`、`create_schedule`、`update_schedule`、`delete_schedule`、`run_schedule`
- Webhook 集成：`list_integrations`、`create_integration`、`update_integration`、`delete_integration`
- 追踪：`create_following`、`update_following`、`delete_following`、`toggle_following`、`run_following`
- 其他：`test_rsshub`

## 分页与脱敏约定

- `list_push_history` 与 `list_following_items` 均返回 `{ items, nextCursor, hasMore }`，携带上次的 `nextCursor` 作为 `cursor` 参数即可继续翻页，无下一页时 `nextCursor` 为 `null`、`hasMore` 为 `false`
- 所有订阅地址与条目链接均去除查询串与用户信息；渠道 secret/token/config 永不输出；`readonly` 档额外屏蔽推送目标 `targetId` 及客户端 `ip`/`userAgent`
