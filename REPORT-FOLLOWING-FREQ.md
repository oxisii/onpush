# REPORT-FOLLOWING-FREQ：追踪条目自定义刷新频率

分支 `feat/following-frequency`，基底 origin/main（a2fceb6）。提交 87ddfc4，已 push 到远端分支。未合 main、未部署，合并部署由协调员做；迁移应用生产前请备份 D1。未动任何生产数据、账号与数据库。

## 需求落地

- **迁移加列**：`drizzle/0028_following_check_interval.sql` 给 `followings` 加 `check_interval_minutes integer NOT NULL DEFAULT 15`，存量条目自动 15 分钟；本地 D1 已 apply 验证
- **按条目到期调度**：`lib/following/interval.ts` 新增 `isFollowingDue`（按各自频率 + lastCheckedAt 判断，未到期跳过）；`runFollowingSweep` 不再用全局 30 分钟节流，workers 里全局 `following` 任务只作巡检节拍（沿用 task_interval_min 巡检间隔）
- **频率范围**：默认 15 分钟，下限 5 分钟，上限 7 天（10080 分钟），`checkIntervalError` 统一校验，分钟 / 小时 / 天展示用 `formatCheckInterval`
- **表单**：追踪新建/设置弹窗加「刷新频率」——预设档位（5 分钟 / 15 分钟 / 30 分钟 / 1 小时 / 6 小时 / 12 小时 / 1 天 / 7 天）+ 自定义数字输入，提交前本地校验；列表桌面新增「频率」列、移动端在行元信息显示「每 X 检查」；页面描述同步更新
- **MCP**：`create_following` / `update_following` 支持 `checkIntervalMinutes`（zod 校验 5–10080，默认 15），`list_followings` / `get_following` / `sanitizeFollowingRow` 返回该字段
- **指令**：`following_create` / `following_update` 支持 `intervalMinutes` 参数（默认 15，越界明示拒绝），指令上下文文案已更新
- **文案规范**：新增用户可见文案末句无句号，按钮仍为最短名词（保存 / 创建 / 取消）

## 验收

- `tsc --noEmit` 0 错误
- `pnpm build` 通过（40 静态页生成正常）
- vitest 全量 79 文件 891 条通过（新增 `tests/following-frequency.test.ts` 12 条：频率上下限与非整数校验、非法回落默认 15、到期判断含 5 分钟/1 小时/7 天自定义档位、同一轮内不同频率条目到期取舍）
- 真浏览器（Playwright + 系统 Chromium 154，本地 dev :3102 + 本地 D1，演示数据 1 渠道 / 1 追踪 30 分钟）：
  - 桌面 1280×900：列表「频率」列显示「每 30 分钟」；新建表单默认「15 分钟」；编辑表单回显「30 分钟」；选「自定义」后出现数字输入（自查发现并修复了选自定义不展开输入的问题）
  - 390×844：列表行元信息显示「每 30 分钟 检查」；新建/设置表单频率控件完整无横向滚动
  - 接口实测（已登录会话）：PATCH 30→10080 成功、20000 返回 400、→5 成功；POST 越界 3 返回 400（本地 feed 因 SSRF 防护不可拉取，创建成功路径由单元测试与既有同规格逻辑覆盖）
  - 截图与脚本未入库（/tmp/freq-shots）；`.dev.vars`、`wrangler.jsonc`、`.wrangler/`、`.next/` 均为 gitignored，未提交

DONE
