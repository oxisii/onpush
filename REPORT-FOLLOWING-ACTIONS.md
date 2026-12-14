# REPORT-FOLLOWING-ACTIONS：追踪列表行操作收进三点菜单 + 列宽/行高协调

分支 `fix/following-row-actions`，基底 origin/main（7691b0a）。提交 `5535c3d`，已 push 到远端同名分支（远端新建）。未合 main、未部署，合并与部署由协调员做。未动生产数据、生产库、账号；本地 D1 为 `.wrangler` 本地库。

## 需求落地

- **共用三点菜单**：`components/shell/row-actions.tsx` 去掉桌面端那排按钮，桌面与移动统一成 ghost 图标 + 下拉菜单，删除项走 `text-kumo-text-danger`，与通道 / 推送接口 / MCP 密钥页的条目处理一致。`恢复` 仍按状态出现（`status !== "active"`），已下线来源只剩 `删除`
- **列宽协调**（`following-table.tsx`）：操作列 232→64，类型 88→104（`已下线来源` 单行放下），通道 220→200，表最小宽 968→936。1280 视口下名称列实得 230px（原来只有 80px），表格 966 宽正好等于容器宽，不再横向滚动
- **行等高**：状态列原先在徽标下面挂一段 `lastError` 文案，把出错行撑高 4px；改成徽标 `title` 悬浮提示错误详情，桌面 6 行全部 57px 等高
- **刷新频率表单单位**：`分钟` 后缀只在「自定义」出现数字输入时渲染；预设档位选「1 小时」时不再多写一个「分钟」。说明文案精简为「每条独立计时，5 分钟到 7 天」，末句不带句号，按钮仍是最短名词（取消 / 保存 / 创建）
- **随共用组件收口的其他页**：健康检查、心跳监控、定时推送、Webhook 集成四页的操作列 128/176/232→64，空出来的宽度回到名称列（表最小宽未动，不会变窄）

## 验收

- `npx tsc --noEmit`：0 错误
- `pnpm build`：通过（Compiled successfully in 14.4s，40 个静态页）
- `pnpm test`：79 文件 / 891 条全通过
- `pnpm lint`：0 error（仅 4 条既有文件里的 unused-vars 警告，不在本次改动范围）
- 真浏览器（Playwright + 系统 Chromium，本地 dev `:3102` + 本地 D1，演示数据 6 条追踪覆盖 active / paused / invalid+lastError / 长名称 / RSSHub / 已下线来源，3 个通道）：
  - 桌面 1280×900 深浅色：6 行等高 57px；`scrollWidth 966 = clientWidth 966`（无横向滚动）；名称列 230px、操作列 64px；菜单项实测 —— 进行中 `[检查, 设置, 删除]`、已暂停 `[恢复, 检查, 设置, 删除]`、已下线来源 `[删除]`；删除项为红色
  - 390×844 深浅色：行等高 79px，页面无横向滚动（`docScrollWidth 390`），菜单在视口内右对齐弹出不被裁
  - 功能实测：`恢复` 把已暂停行改回追踪中；`检查` 刷新了上次检查时间；`删除` 先弹确认框「确认删除追踪「阮一峰的网络日志」？」，取消保留、确认后行消失、菜单随之关闭
  - 其他共用菜单页：健康检查 / 心跳监控 / 定时推送 / Webhook 集成各页菜单项与改动前一致，均无横向溢出
  - 截图留在 `/tmp/following-actions-shots/`（`desktop-{light,dark}-list.png`、`desktop-*-menu-row{1,2,6}.png`、`mobile-*-list.png`、`mobile-*-menu-row2.png`、`desktop-*-form-{preset,custom}.png`、`page-*.png`），未入库

## 需要协调员知道的

- `RowActions` 是共用组件，本次改动天然覆盖健康检查、心跳监控、定时推送、Webhook 集成四页的桌面端外观（按钮排 → 三点菜单）；列宽同步收口，功能未变
- 状态列的 `lastError` 由常驻文案改为徽标 `title` 悬浮提示，这是「行等高」的取舍：换行高一致，代价是错误详情要 hover 才看得到。若希望常驻可见，可改回但行高会再次不齐，或另开一列
- 移动端「推送」开关仍是桌面端专有（改动前即如此），本次未把它塞进菜单，避免越界改共用组件语义
- 本地跑起来需要 `wrangler.jsonc`（复制 `wrangler.example.jsonc` 后删掉 `ai` 绑定，否则 wrangler 走远程报缺 `CLOUDFLARE_API_TOKEN`）和 `.env.local`（`AUTH_SECRET` + `AUTH_TRUST_HOST`；中间件读 `process.env`，只配 `.dev.vars` 会 `MissingSecret` 进而 `/login` 与 `/` 互相重定向）。两者都被 gitignore，未提交

DONE
