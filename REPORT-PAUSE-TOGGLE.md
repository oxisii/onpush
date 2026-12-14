# REPORT-PAUSE-TOGGLE：各列表三点菜单统一暂停/恢复切换

分支 `feat/pause-resume-toggle`，基底 origin/main（17fd202）。提交 `06ca3f4`，已 push 到远端同名分支。未合 main、未部署，合并与部署由协调员做。未动生产数据、生产库、账号；本地 D1 为工作树内 `.wrangler` 本地库（演示数据）。

## 需求落地

- **8 个列表全覆盖**：追踪、健康检查、心跳监控、定时推送、通知渠道、推送接口、Webhook 集成、MCP 密钥的行三点菜单第一个位置统一放暂停/恢复切换项，同一位置一个按钮，文案按状态显示「暂停」（运行态）或「恢复」（暂停态），删除仍是红色单独项
- **后端补齐（权限与现有编辑一致，都走 requireUser + 属主校验）**：
  - 追踪 `PATCH /api/followings/:id` 补 `pause`（status → paused，保留已见记录）；已有 `resume` 不变。巡检只认 active，暂停后自然停止检查与推送
  - 定时推送 `scheduled_pushes.status` 枚举补 `paused`（SQLite text 无约束，无需迁移）；`PATCH /api/schedules/:id` 补 `action: pause/resume`（pending ↔ paused，非法组合忽略）。认领 SQL 只认 pending/sending，暂停中到期不会被发送，恢复后按原触发时间回到待发送
  - MCP 工具同步：`update_following` 补 pause 入参，`update_schedule` 的 action 枚举补 pause/resume
  - 监控、心跳、Webhook 集成的 PATCH 已有 `isActive`，通知渠道 PATCH 已有 `status`，推送接口已有 `POST /api/endpoints/:id/toggle`，MCP 密钥 PATCH 已有 `enabled`——菜单直接复用，不重复建接口
- **暂停态可见**：健康检查状态列与移动端徽标在 `isActive=false` 时显示「已暂停」（暂停后健康状态不再刷新，故直接替换显示）；心跳行内显示「已暂停」徽标（该页无状态列，桌面移动都可见）；定时推送补「已暂停」徽标
- **既有独立开关不冲突**：渠道编辑弹窗的「停用/启用」、MCP 密钥表格 Switch 与菜单项同语义同接口；追踪的「推送」Switch 是静音开关，与暂停（停止检查）语义不同，两者并存
- 文案助手 `lib/pause-toggle.ts` 单一来源；不写解释性注释；用户可见文案末句无句号，菜单项为最短名词

## 验收

- `npx tsc --noEmit`：0 错误
- `pnpm build`：通过
- `npx vitest run`：80 文件 / 902 条全通过，含新增 `tests/pause-toggle.test.ts`（文案助手、追踪状态迁移、定时推送合法迁移）与 `tests/security-schedules.test.ts` 新用例（暂停中任务到期不被认领，恢复回 pending 后才发送）
- `pnpm lint`：0 error（7 条 unused-vars 警告均为既有文件，不在本次改动范围）
- 真浏览器（Playwright + 系统 Chromium，本地 dev `:3102` + 本地 D1，演示数据覆盖 8 个列表的运行/暂停两态）：
  - 桌面 1280×900 深浅色 + 移动 390×844 深浅色共 4 轮：每页菜单打开截图，运行行第一项「暂停」、暂停行第一项「恢复」，全部符合；各页 `docScrollWidth` 等于视口宽，无横向溢出
  - 功能实测（桌面浅色轮）：16 次切换点击 API 全 200，菜单文案随状态翻转（暂停 → 恢复 → 暂停），复原确认；特殊行——已下线来源只剩「删除」、源失效行显示「恢复」、定时推送已发送/已取消行只剩「删除」、暂停中的待发送行显示「恢复 | 删除」
  - 截图 72 张留在 `/tmp/pause-shots/`（`{desktop,mobile}-{light,dark}-{页面}-menu-{active,paused}.png` 及列表整页图），未入库

## 需要协调员知道的

- 定时推送「暂停」语义：按住不发，恢复后仍按原触发时间发送（若恢复时已过点，下一轮巡检立即发出）；「取消」仍只对待发送可用，两者并存于菜单（待发送行：暂停、取消、删除）
- 健康检查暂停后状态列显示「已暂停」，原健康状态被替换显示（暂停期间不巡检，旧状态已过期）；恢复后下一轮巡检刷新
- MCP 工具此次只补齐 followings 的 pause 与 schedules 的 pause/resume 入参，未新增工具；指令侧（Claw/TG/QQ）本就没有启停指令，未动
- 本地跑起来需要 `wrangler.jsonc`（复制主 checkout 的、去掉 ai 绑定）、`.dev.vars` 与 `.env.local`（AUTH_SECRET + AUTH_TRUST_HOST），均被 gitignore，未提交；dev 期间 Turbopack 偶发内部 panic 会丢本地 D1 未落盘数据（演示数据重建过一次），与本次改动无关
- pnpm 12 运行时生成过 `pnpm-workspace.yaml` 构建审批占位文件，已删除，未入库

DONE
