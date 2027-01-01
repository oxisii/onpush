# OnPush 控制台面包屑清理

在 instabox-box3 上由 Codex（GPT-6）直接执行，分支 `task/remove-breadcrumbs`，基底为拉取核对后的 `origin/main`（`9aba61e`）

## Git 依据与范围

- `git grep -iE 'breadcrumb|面包屑' 9334af4^1` 在合并前主线 `1d664ab` 无命中。当前基底的实现只在共享外壳及其全局样式中出现
- `git log -Sshell-breadcrumb -- components/shell/app-shell.tsx` 定位到 2026-12-28 的 `59815e7`。该提交是 `9334af4^2` 的祖先，经 FinTrack 合并提交 `9334af4` 进入主线
- 删除 `components/shell/app-shell.tsx` 的面包屑导航、`ChevronRight` 导入与 `activeGroup` 查找，删除 `app/globals.css` 中两条专属规则
- `git show 59815e7 -- components/shell/nav.ts` 确认分组级图标同次引入。侧栏回退后仅面包屑读取，故清除分组类型的图标字段及三处赋值
- 保留 `shell-title`、顶栏操作区、侧栏分组与菜单项图标、移动导航，以及高亮当前菜单所需的 `activeItem`。未修改任何单页

## 浏览器验收

Chromium 通过本地测试账号访问 Next.js 开发服务及本地 D1。桌面 1440×900、手机 390×844，各测深浅两色。截图隐藏 Next.js 开发工具浮标

[全部截图](docs/remove-breadcrumbs/) 按阶段、路由、宽度、主题命名。下表为推送接口页对照

| 视口 | 改前 | 改后 |
| --- | --- | --- |
| 1440 light | [改前](docs/remove-breadcrumbs/before-endpoints-1440-light.png) | [改后](docs/remove-breadcrumbs/after-endpoints-1440-light.png) |
| 1440 dark | [改前](docs/remove-breadcrumbs/before-endpoints-1440-dark.png) | [改后](docs/remove-breadcrumbs/after-endpoints-1440-dark.png) |
| 390 light | [改前](docs/remove-breadcrumbs/before-endpoints-390-light.png) | [改后](docs/remove-breadcrumbs/after-endpoints-390-light.png) |
| 390 dark | [改前](docs/remove-breadcrumbs/before-endpoints-390-dark.png) | [改后](docs/remove-breadcrumbs/after-endpoints-390-dark.png) |

共核对 44 组、88 张截图。改前 9 个导航页各有一处面包屑，个人设置和系统设置原本没有。改后 11 页均无面包屑，标题逐组一致，未发现横向溢出

## 验收与测试修正

工作盘空间不足，在系统盘用基底归档与逐文件核对的改动运行 `pnpm install`、本地服务及验收。构建与浏览器使用独立副本

首次全量测试有 2 例失败。会话样本于 2026-12-31 到期，测试运行日为 2027-01-01。独立提交 `9db9309` 在 `tests/user-sessions.test.ts` 的共享参数中传入样本有效期内的固定时间，未改断言或生产鉴权逻辑

- `pnpm exec tsc --noEmit` 零错误
- `pnpm exec vitest run` 全部 84 个文件、944 个用例通过
- `pnpm build` 通过
- `git diff --check` 通过

DONE
