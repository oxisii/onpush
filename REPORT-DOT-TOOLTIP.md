# OnPush 状态圆点悬浮双重提示修复

分支 `fix/dot-tooltip`，基底 `origin/main`（`cabcf75`）。仅推送功能分支，未合并 main，未部署

## 改动

- `components/shell/row-status-dot.tsx`：状态圆点的 `Tooltip.Trigger` 去掉原生 `title={label}`，保留 `aria-label` 与 Radix 自定义气泡。悬浮或键盘聚焦时只剩自定义气泡，不再叠出浏览器原生 title 提示
- 气泡沿用 `side="bottom" align="start"`，位于名称下方。实测气泡与行名称无重叠，不遮挡名称
- 全站同模式排查：自定义气泡只有 `RowStatusDot` 一处（`@radix-ui/react-tooltip` 仅此文件引入），用于追踪、定时推送、健康检查、Webhook 集成四个列表。其余 `title=` 都是只有原生提示、没有自定义气泡的元素（渠道徽章、渠道状态徽章、字标、侧栏导航、头像、RSSHub 提示、Webhook 地址），保留原样以免丢掉唯一的提示；`app/globals.css` 没有伪元素气泡
- 未新增解释性注释；气泡内可见文案沿用原有形态，错误摘要仍会去掉末尾句号

## 验收

- `pnpm exec tsc --noEmit`：0 错误
- `pnpm build`：通过，退出码 0，静态与动态路由均正常产出
- `pnpm test`：全量通过，80 个文件、902 个测试
- 真浏览器（Playwright 1.56 + 系统 Chromium 154，本机 `next dev` + 本地 D1 演示数据，本地账号登录）：追踪页 4 个圆点 `title` 属性全为 `null`；悬浮失效圆点只出现 1 个自定义气泡（`aria-label="源失效"`），内容为状态、上次检查时间和 `HTTP 404` 摘要；气泡盒 `x=289 y=281 185.6×74`，行名称盒 `x=315 y=256.5 65×20`，气泡整体在名称下方且不重叠；键盘聚焦同一圆点同样只有 1 个气泡
- 本地 `next dev` 左下角的 “1 Issue” 是既有的开发模式水合告警，未改动该路径，与本次修复无关

## 截图

- [悬浮：单个自定义气泡](shots/dot-tooltip-hover.png)
- [键盘聚焦：单个自定义气泡](shots/dot-tooltip-focus.png)

## 说明

- `node_modules` 由 `pnpm install --frozen-lockfile` 从内容寻址存储硬链接安装；`.env.local`、`.dev.vars`、`wrangler.jsonc`、`.wrangler/`、`.next/` 均为 gitignore 本地临时产物，未入库
- 只用本地 D1 与本地账号，生产数据与线上环境未触碰

DONE
