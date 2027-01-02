# OnPush 只读密钥生成入口核实与补齐报告

- 分支：`task/readonly-key-entry`（基底 `origin/main@a10d3c2`）
- 工作树：`/data/workspace/onpush-rokey`
- 引擎与机器：Antigravity（`instabox-box1`）

## `/mcp-keys` 逐项核实与缺口补齐

### 1. 生成只读档密钥（备注名可填）

- **已有**
  - 控制台入口：`components/shell/nav.ts:65`（侧边栏「集成 → MCP 密钥」指向 `/mcp-keys`）、`app/(console)/mcp-keys/page.tsx:11-67`（仅所有者可访问）
  - 新建入口与弹窗：`app/(console)/mcp-keys/mcp-keys-manager.tsx:212-214`（「新建」按钮）与 `app/(console)/mcp-keys/mcp-keys-dialogs.tsx:33-98`（`CreateKeyDialog`）
  - 备注名输入：`app/(console)/mcp-keys/mcp-keys-dialogs.tsx:71-78`（`#mcp-key-name`，上限 100 字，留空自动回退脱敏标识）；创建后可通过行菜单「更改备注」（`RenameKeyDialog`）修改
  - 后端创建接口：`app/api/mcp-keys/route.ts:11-56`（`POST /api/mcp-keys` 接受 `name` 与 `tier ∈ MCP_KEY_TIERS`，`lib/db/schema/mcp-keys.ts:4` 已包含 `"readonly"`，响应附 `Cache-Control: no-store`）
- **本次未重做**，保持既有创建流程与接口不变

### 2. 只读范围清楚显示

- **已有**
  - 列表权限列：`app/(console)/mcp-keys/mcp-keys-table.tsx:25,82,87` 复用 `lib/access/tiers.ts:43-47` 的 `ACCESS_TIER_LABELS`，显示「只读（readonly）」
  - 页头 `ⓘ` 浮窗：`app/(console)/mcp-keys/page.tsx:52` 已简述三档，但 `readonly` 范围漏列「监控」，且 `push` 档未列「渠道」
  - 权限与工具文档：`docs/mcp.md:1-65` 已完整列出 `readonly`（12 工具）/ `push`（3 工具）/ `full`（45 工具）与脱敏约定
- **发现缺口与本次补齐**
  1. **新建与修改权限弹窗选项文案不清且 `push` 档描述失实**：原 `CreateKeyDialog` 与 `TierKeyDialog` 写着 `readonly（仅只读查询）` 与 `push（仅推送与只读查询）`，既未点明只读具体范围，又让 `push` 档看起来包含全部只读查询（实际 `push` 档仅 3 工具，不含追踪、推送历史、心跳与状态汇总）
     - **已补齐**：在 `lib/access/tiers.ts:55-62` 统一导出 `ACCESS_TIER_OPTION_LABELS` 与 `ACCESS_TIER_SCOPE_HINT`；`app/(console)/mcp-keys/mcp-keys-dialogs.tsx:82-96,174-191` 遍历 `ACCESS_TIERS` 渲染三档选项，清晰标出 `readonly（只读：查追踪、历史与状态，不可推送与写入）`、`push（推送：发推送与基础渠道/监控列表）`、`full（全部：所有查询、推送与管理功能）`
  2. **新建与修改权限弹窗缺少 `ⓘ` 范围说明**：未放任何副行解释文字，在两个弹窗的「权限档位」标签旁复用全站 `InfoHint` 组件（`app/(console)/mcp-keys/mcp-keys-dialogs.tsx:84,177`）折入完整范围说明（`readonly` 12 工具范围、不可推送与写入、不返回凭据与推送目标 ID；`push` 3 工具；`full` 45 工具）
  3. **页头 `ⓘ` 补齐「监控」与「渠道」**：`app/(console)/mcp-keys/page.tsx:52` 补全为 `服务/监控/渠道/心跳状态` 与 `基础渠道/监控查询`

### 3. 吊销 / 删除

- **已有**
  - 停用即吊销：列表行内 `<Switch>`（`app/(console)/mcp-keys/mcp-keys-table.tsx:74-78,90`）与操作菜单「暂停 / 恢复」（`mcp-keys-table.tsx:110-112`）调 `PATCH /api/mcp-keys/[id]`（`app/api/mcp-keys/[id]/route.ts:20-46`），停用后 `verifyMcpKey`（`lib/mcp/keys.ts:44`）直接拒绝
  - 重置密钥（吊销旧值换新值）：操作菜单「重置密钥」（`mcp-keys-table.tsx:135-140`）→ `ResetKeyDialog` → `POST /api/mcp-keys/[id]/regenerate`（`app/api/mcp-keys/[id]/regenerate/route.ts:8-21`），更新 `keyValue` / `keyHash` 并清空关联通道绑定（`lib/mcp/keys.ts:71-79`）
  - 永久删除：操作菜单「删除」（`mcp-keys-table.tsx:141-146`）→ 二次确认 → `DELETE /api/mcp-keys/[id]`（`app/api/mcp-keys/[id]/route.ts:48-59`），外键 `onDelete: "cascade"` 自动清理 `channel_key_bindings` 与 `mcp_bind_codes`（`lib/db/schema/channel-key-bindings.ts:9`、`lib/db/schema/mcp-bind-codes.ts:8`）
  - 通道绑定撤销：`app/(console)/mcp-keys/channel-bindings.tsx:37-47,94-101` 支持逐条撤销
- **本次补齐**
  - `app/(console)/mcp-keys/mcp-keys-manager.tsx:154-159`：删除密钥成功后同步清理客户端内存中的 `keyCache[item.id]`，与重置密钥行为一致

### 4. 复制密钥

- **已有**
  - 列表行操作菜单「复制密钥」（`app/(console)/mcp-keys/mcp-keys-table.tsx:113-125`）：按下预取、点击通过 `GET /api/mcp-keys/[id]/reveal`（`app/api/mcp-keys/[id]/reveal/route.ts:8-22`，`Cache-Control: no-store`）写入剪贴板并弹 toast「密钥已复制」（`mcp-keys-manager.tsx:104-127`）
- **发现缺口与本次补齐**
  - 创建或重置后立即弹出的「密钥已生成」弹窗（`RevealKeyDialog`，`app/(console)/mcp-keys/mcp-keys-dialogs.tsx:246-286`）文案提示「复制保存后关闭」，但底部原本只有「关闭」按钮，缺少一键「复制」按钮
  - **已补齐**：复用同文件 `BindCodeDialog` 的按钮样式与反馈逻辑，在 `RevealKeyDialog` 底部增加「复制」按钮，点击直接写入剪贴板并弹「密钥已复制」反馈

### 5. 只读权限硬隔离核实

- `lib/access/tiers.ts:18-41`：`readonly` 仅含 6 个读 scope，不含 `push:send` 与 `admin:write`
- `lib/mcp/tools.ts:18-49` + `lib/mcp/guard.ts`：注册期与调用期双重硬校验，`readonly` 仅注册 12 个读工具
- 现有单元测试 `tests/mcp-tiers.test.ts` 与 `tests/mcp-readonly.test.ts` 已覆盖 12 工具列表、Streamable HTTP JSON-RPC `tools/list` / `tools/call` 写工具硬拒、脱敏与游标分页

## 第二轮增补（Roye 补充：可选只读和修改权限）

### 1. 生成密钥默认选中只读

- 在 `lib/access/tiers.ts` 新增并导出 `DEFAULT_ACCESS_TIER: AccessTier = "readonly"`
- `app/(console)/mcp-keys/mcp-keys-manager.tsx`：新建弹窗 `tier` 初始值与创建成功后的重置值统一改用 `DEFAULT_ACCESS_TIER`（原为 `"push"`）；修改权限弹窗 `openTier` 保持 `setTierValue(item.tier)`，继续显示该密钥当前档位不变
- `app/api/mcp-keys/route.ts`：`POST /api/mcp-keys` 缺省 `tier` 默认值同步改用 `DEFAULT_ACCESS_TIER`（`"readonly"`），保持最小权限默认口径

### 2. 三档与「只读 / 修改」对应关系及文案口径

| 档位值 | 所属大类 | 下拉选项文案（`ACCESS_TIER_OPTION_LABELS`） | 列表短标签（`ACCESS_TIER_LABELS` / `ACCESS_TIER_SHORT_LABELS`） | 能力范围 |
| --- | --- | --- | --- | --- |
| `readonly` | 只读（默认） | `只读（readonly）：查追踪、历史与状态，不可推送与写入` | `只读（readonly）` / `只读` | 12 个只读查询工具，不可推送与写入，不返回凭据与推送目标 ID |
| `push` | 修改 | `修改·推送（push）：发推送与基础渠道/监控列表` | `推送（push）` / `推送` | 3 个工具，仅发推送与基础渠道/监控列表 |
| `full` | 修改 | `修改·全部（full）：全部查询、推送与管理功能` | `全部（full）` / `全部` | 45 个工具，全部查询、推送与管理功能 |

- `lib/access/tiers.ts`：按「只读 / 修改·推送 / 修改·全部」口径更新 `ACCESS_TIER_OPTION_LABELS` 与 `ACCESS_TIER_SCOPE_HINT`；列表 `ACCESS_TIER_LABELS` 与 `ACCESS_TIER_SHORT_LABELS` 保持简洁不变
- `app/(console)/mcp-keys/page.tsx`：页头 `ⓘ`（`PageHeader.details`）同步「新建默认只读」及「只读 / 修改·推送 / 修改·全部」表述，末句无句号
- `tests/mcp-keys-readonly-entry.test.ts`：补充默认只读（弹窗默认值、创建后重置、修改权限保持原档位、API 缺省档位默认 `readonly`）及「只读 / 修改·推送 / 修改·全部」文案与 `ⓘ` 校验

## 变更文件清单

- `lib/access/tiers.ts`：新增 `DEFAULT_ACCESS_TIER`、`ACCESS_TIER_OPTION_LABELS`、`ACCESS_TIER_SCOPE_HINT`（第二轮按只读/修改口径更新）
- `app/(console)/mcp-keys/mcp-keys-dialogs.tsx`：新建/修改权限弹窗补齐 `ⓘ` 范围说明与准确选项文案；`RevealKeyDialog` 补齐一键「复制」按钮
- `app/(console)/mcp-keys/mcp-keys-manager.tsx`：新建弹窗默认档位与创建后重置改用 `DEFAULT_ACCESS_TIER`（`readonly`），修改权限保持原档位；删除密钥后同步清除本地 `keyCache`
- `app/(console)/mcp-keys/page.tsx`：页头 `ⓘ` 同步默认只读与「只读 / 修改·推送 / 修改·全部」范围说明
- `app/api/mcp-keys/route.ts`：`POST /api/mcp-keys` 缺省 `tier` 默认值改为 `DEFAULT_ACCESS_TIER`（`readonly`）
- `tests/mcp-keys-readonly-entry.test.ts`：覆盖默认只读、只读/修改文案与 `ⓘ` 口径、档位修改及「创建只读密钥 → 查看原文 → 停用吊销 → 删除」全生命周期单测

## 验证结果

- `pnpm exec tsc --noEmit`：0 错误
- `pnpm test`（`vitest run`）：87 个测试文件、966 个用例全部通过（含 `tests/mcp-keys-readonly-entry.test.ts` 3 个用例）
- `pnpm exec eslint`（本轮变更 5 个文件）：0 错误、0 警告
- `pnpm build`：通过（`/mcp-keys`、`/mcp` 与 `/api/mcp-keys` 路由均正常构建）；构建完成后已清理 `.next`
- 全程无任何密钥原文写入日志、报告或提交

## Roye 面板操作步骤（为 oCloud 生成只读密钥）

> 切勿给 oCloud 分配 `full` 或 `push` 档密钥，仅分配 `readonly` 档

1. 使用管理员账号登录 OnPush 控制台，进入左侧「集成 → MCP 密钥」（`/mcp-keys`）
2. 点击右上角「新建」
3. 在「名称」栏填写备注名（例如「oCloud 聚合主页」），「权限档位」已默认选中 `只读（readonly）：查追踪、历史与状态，不可推送与写入`（如需修改权限可改选 `修改·推送（push）` 或 `修改·全部（full）`，可悬停或点按右侧 `ⓘ` 核对范围）
4. 点击「创建」，在弹出的「密钥已生成」弹窗中点击「复制」按钮复制密钥（之后也可在列表右侧 `⋯` 菜单点「复制密钥」）
5. 打开 oCloud 对接管理，填入 OnPush 服务地址与刚复制的只读密钥保存
6. 日后需要吊销时，在 `/mcp-keys` 列表关闭对应行的状态开关（立即停用），或点右侧 `⋯` 菜单选择「重置密钥」/「删除」

## 待协调员合入部署与生产实测

本机为开发机 `instabox-box1`，未存放生产只读密钥（现存生产只读密钥「聚合主页」在 `hwsg`），本线按规范未合 `main`、未部署、未动生产数据：

1. 审阅并合并分支 `task/readonly-key-entry` 至 `main`，执行部署；部署成功后按日期版本号 `27.01.03.x` 打 tag
2. 在 `hwsg` 使用现有只读密钥「聚合主页」（不将密钥值输出到终端日志或报告）向生产 `POST /mcp` 执行一次实测复核：
   - `tools/list`：确认仅返回 12 个只读工具
   - 读工具（如 `get_status_summary`、`list_followings`、`list_push_history`）：确认调用成功
   - 推送与写工具（`send_push`、`create_following`、`delete_channel`）：确认均被拒绝（`error` 或 `isError: true`）

DONE
