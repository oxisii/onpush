# 报告：暗色模式本征灰 Eigengrau 阶梯

## 概要

暗色底色改为本征灰 Eigengrau `#16161D`（oklch 20.3% 0.014 285，蓝紫色相 285），全部层级共用同一色相、以明度逐级提亮区分，无纯黑纯灰平涂。浅色模式零改动。改动收敛在 `app/globals.css` 单文件的暗色作用域（`html[data-mode="dark"]` 变量块与暗色硬编码覆盖段），未逐页打补丁，无解释性注释。

## 明暗阶梯（oklch，色相统一 285，色度随明度递增）

| 层级 | 变量 | 明度 |
| --- | --- | --- |
| 侧栏（最底） | `--sidebar` | 17.5% |
| 页面背景 | `--canvas` / `--background` | 20.3%（#16161D）/ 21% |
| 表格浅填充 | `--kumo-tint` | 23.5% |
| 卡片 / 输入框 | `--card` | 24.9%（#20202B） |
| 浮层弹窗 / 下拉菜单 | `--popover` / `--kumo-base` | 27.4%（#262633） |
| 最高浮层 | `--kumo-elevated` / `--accent` | 30% |
| 边框 / 分隔 | `--border` / `--input` / `--kumo-fill` | 32.9% |
| 悬浮态（最亮） | `--kumo-fill-hover` | 36% |

配套对齐：暗色 `.kumo-panel` 阴影由纯黑改为同色相深灰并加高度投影；`.kumo-badge-neutral` / `.kumo-status-idle` 中性色由无色相灰改为同色系；`--kumo-scrim` 遮罩带色相（14% 0.012 285 / 0.7）；品牌按钮 `--primary` / `--kumo-brand` 注入低色度蓝紫调。文字前景 96%、次要文字 74% 保持，对卡片/背景对比度 ≥7:1。

## 验收结果

- `tsc --noEmit`：0 错误
- `pnpm build`：通过
- `vitest`：77 文件 / 856 用例全部通过

## 真浏览器验证（Chromium headless，本地 next dev + 本地 D1）

计算样式取证：body = `oklch(0.203 0.014 285)`（精确 #16161D）；卡片 panel = `oklch(0.249 0.021 285)`；弹窗/菜单 = `oklch(0.274 0.024 285)`；遮罩带色相。像素采样：暗色各层 B−R 通道差 +6~+13（蓝紫调可感知），canvas 采样 rgb(32,32,43)=#20202B，弹窗 rgb(38,38,51)=#262633；浅色各层 B−R=0、纯白/中性灰与改动前一致，浅色零改动确认。

### 截图（存于 `screenshots-dark/`）

- `screenshots-dark/dark-login.png` — 登录页（暗）
- `screenshots-dark/dark-channels.png` — 渠道列表（暗）
- `screenshots-dark/dark-settings.png` — 设置页（暗）
- `screenshots-dark/dark-channel-dialog.png` — 新建渠道弹窗 + 遮罩（暗）
- `screenshots-dark/dark-dropdown.png` — 用户下拉浮层（暗）
- `screenshots-dark/dark-nav-hover.png` — 侧栏悬浮态（暗）
- `screenshots-dark/light-login.png` — 登录页（浅色对照）
- `screenshots-dark/light-channels.png` — 渠道列表（浅色对照）
- `screenshots-dark/light-settings.png` — 设置页（浅色对照）
- `screenshots-dark/light-channel-dialog.png` — 渠道弹窗（浅色对照）
- `screenshots-dark/light-dropdown.png` — 用户下拉浮层（浅色对照）

## 备注

- 本地验证用的 `wrangler.jsonc` / `.env` / `.wrangler` 均为 gitignored 文件，未入库；完工已清 `.next`。
- 验证账号 `darkverify` 仅存在于本地 D1，不涉及生产数据。
- 未合 main、未部署，由协调员执行。

DONE
