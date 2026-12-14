# OnPush 追踪列表状态圆点

分支 `feat/following-status-dot`，基底 `origin/main`（`1d80c47`）。仅推送功能分支，未合并 main，未部署

## 改动

- 追踪列表删除独立状态列，名称前显示现有状态对应的圆点：追踪中绿、已暂停灰、源失效红
- 鼠标悬浮或 Tab 聚焦显示状态、已有的上次检查时间和错误摘要，Esc 关闭。圆点有 `aria-label` 和 `title`
- 名称列使用固定宽度列之外的剩余空间，追踪表格桌面最小宽度由 936px 降至 848px。气泡挂载到表格滚动区域外，打开时不改变行高
- 健康检查、定时推送和 Webhook 集成也有独立状态列及移动端重复徽章，已统一为圆点。MCP 密钥保留可直接操作的启停开关

## 验收

- `pnpm exec tsc --noEmit` 通过，0 错误
- `pnpm build` 通过，生成 40 个静态页面。构建输出包含既有 ESLint 警告，pnpm 9 冻结锁文件校验也已通过
- `pnpm test` 全量通过，80 个文件、902 个测试
- Playwright 驱动本机 Chromium 154，使用本地 Next.js 服务及独立 D1 演示数据。已验证浅色和深色下的绿、灰、红圆点及深色气泡背景，悬浮显示状态、检查时间和 HTTP 404 摘要，Tab 可达，Esc 可关闭
- 1280px 和 390px 下，气泡开关前后追踪行高一致。390px 下页面宽度 390px，追踪表格视口和内容均为 356px，气泡在视口内。另实测健康检查、定时推送和 Webhook 集成的 390px 列表与气泡
- 本地开发模式的根布局有 nonce 和预先写入主题属性的 hydration 警告，Webhook 集成页也输出既有的服务端相对地址与客户端完整地址差异。截图隐藏了 Next.js 开发浮层，页面和气泡均由真实浏览器渲染
- 未找到可供 `cp -al` 克隆的已安装 OnPush 依赖树。本次由 pnpm 从内容寻址存储硬链接到工作树，缺失包从注册表补齐；未链接到其他工作树的 `node_modules`

## 截图

- [追踪浅色总览与三种状态](shots/following-light-overview.png)
- [追踪浅色悬浮及错误详情](shots/following-light-hover.png)
- [追踪键盘焦点](shots/following-keyboard-focus.png)
- [追踪深色悬浮](shots/following-dark-hover.png)
- [追踪深色 390px](shots/following-dark-390.png)
- [健康检查深色 390px](shots/monitors-dark-390.png)
- [定时推送深色 390px](shots/schedules-dark-390.png)
- [Webhook 集成深色 390px](shots/integrations-dark-390.png)

DONE
