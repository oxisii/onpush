# OnPush MCP 推送历史归属 实施报告

- 分支：`feat/mcp-history-owner`，基底 `origin/main@02668fa`，已推送到 `origin`
- 工作树：`/data/workspace/onpush-mcp-history`，node_modules 走 pnpm 硬链接，主 checkout 分支未动
- 引擎：Vibe（Cmd/Grok/agy 额度当日已尽，按简报切 Vibe）

## 盘点结论

- `push_history` 表（`lib/db/schema/push-history.ts`）已有 `source_type` / `source_label`，记录点单一：`sendToChannels` 与其余来源都走 `lib/push-history.ts` 的 `recordPushHistory`
- MCP `send_push`（`lib/mcp/tools/push.ts`）本来就调 `sendToChannels`，`source.label` 是 `密钥名（档位）`，但没有独立归属字段；密钥备注存在 `mcp_keys.name`
- 因此扩展现有不做平行记录：加一列 `source_owner`，`source_type` 仍是 `mcp`，来源筛选不受影响

## 实现内容

### 表结构与迁移

- `push_history` 增列 `source_owner text`（可空），迁移 `drizzle/0029_modern_electro.sql`：`ALTER TABLE push_history ADD source_owner text`（`drizzle-kit generate` 产出，含 `meta/0029_snapshot.json` 与 journal）
- 老记录 `source_owner` 为 NULL，不回填假数据，展示回落原 `source_label`

### 归属取值（绝不记录密钥原文）

`lib/push-history.ts` 新增：

- `normalizeOwnerName`：压缩空白、截断 100 字
- `resolveMcpKeyOwner`：有备注用备注名；无备注时按密钥主体脱敏成 `密钥 ABCD…7890`（只留前 4 后 4）；读不到原文时退到密钥 id 前缀 `密钥 abcdef`
- `mcpOwnerFallback` / `maskLegacyMcpKey` / `mcpOwnerFallbackLabel`：上述兜底标识
- `sourceOwnerText`：展示口径，`mcp` 拼成 `MCP · <归属>`，其他来源原样返回归属名（当前只有 MCP 会写归属）
- `recordPushHistory` 写入 `sourceOwner`，缺省为 NULL

### MCP 侧

- `lib/mcp/context.ts`：`McpMeta` 增 `keyId` / `owner`，上下文改为持有 `source: PushSourceMeta`（来源标签逻辑从工具里挪到上下文，行为不变）
- `app/mcp/route.ts`：验过密钥后 `owner: await resolveMcpKeyOwner(db, record)`
- `lib/mcp/tools/push.ts`：`send_push` 直接用 `ctx.source`，不再就地拼来源
- `app/api/mcp-keys/route.ts`：新建密钥的备注可留空（原来必填），留空时存兜底名，保证归属永远有可辨识标识；`app/(console)/mcp-keys/mcp-keys-dialogs.tsx` 同步放开按钮并补一句说明

### 展示

- `push-history-manager.tsx` 列表「来源」列与移动端行信息显示 `MCP · Grok Bot`（无归属时回落原 `source_label`），详情弹窗同样显示 `时间 · MCP · Grok Bot`
- 来源筛选下拉仍是 `MCP`，`listPushHistory` 的 `sourceType` 过滤未改
- 其他来源（接口、Bark、追踪、监控、定时、集成、通道测试、日报、周报、指令）不写 `source_owner`，展示与记录零变化

## 验收结果

- `npx tsc --noEmit` 0 错误
- `pnpm build` 通过（路由表含 `/push-history`、`/mcp`、`/mcp-keys`）
- `npx vitest run`：80 文件 912 用例全过
- 新增单测（`tests/push-history.test.ts`，本文件 31 例）：归属写入与净化、超长截断、无备注脱敏标识、有备注不读密钥原文、来源筛选仍按 MCP 不漏归属行、`buildMcpContext` + `sendToChannels` 端到端写入 `sourceOwner`、其他来源不带归属；`tests/mcp-tiers.test.ts` / `tests/security-mcp-monitor-tier.test.ts` 的 `McpContext` 夹具随类型补齐
- ESLint 对改动文件无输出

## 本地模拟（本地 D1，生产数据未动）

- 工作树自建 `.wrangler` 本地 D1，迁移 0000–0029 全新应用；本地 `wrangler.jsonc` / `.dev.vars` / `.env.local` 均为 gitignore 的临时文件，验证后已删
- 本地起 `next dev`，注册本地账号 `roye`，建 webhook 渠道指向本地接收桩 `127.0.0.1:4788`
- 建两把 push 档 MCP 密钥：备注 `Grok Bot`、备注留空
- 两把密钥各走一遍真实 `/mcp` 握手 + `tools/call send_push`，接收桩实收两条推送，回执 `ok: true`
- 推送历史接口实测：

| source_type | source_label | source_owner | 标题 |
| --- | --- | --- | --- |
| mcp | Grok Bot（push） | Grok Bot | Grok Bot 推送 |
| mcp | 密钥（push） | 密钥 | 无备注密钥推送 |
| channel_test | 本地接收桩 | NULL | （通道测试，展示不变） |
| mcp | mcp（full） | NULL | 改版前的 MCP 推送（手工造的旧记录，展示保持原样） |

- 截图（`shots/`，1280 宽 2x）：
  - `mcp-history-owner.png` 列表：`MCP · Grok Bot`、`MCP · 密钥`、通道测试行照旧、旧记录行照旧
  - `mcp-history-owner-detail.png` 详情：`2026-12-22 19:11 · MCP · Grok Bot`
  - `mcp-history-owner-dark.png` 暗色列表
- 提示：本地 `send_push` 首次推送被出站策略拦成「目标地址不允许」，本地验证需 `OUTBOUND_ALLOW_PRIVATE=true` 起 dev（仅本地环境变量，未入库、未改代码）；真实渠道不受影响

## 备注

- 未合 main、未部署、未动生产数据
- 迁移只加可空列，线上应用后旧行显示保持现状；新推送开始带归属
- 归属与 `source_label` 都随密钥改名变化：历史行保留当时的备注名

DONE
