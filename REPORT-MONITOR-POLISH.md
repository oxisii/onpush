# 健康检查与心跳监控优化

健康检查与心跳监控各自保留独立页面，共用列表、状态圆点、三点菜单和表单布局。桌面固定名称、时间与操作列，剩余空间用于推送目标。移动端在同一行组件内以两列呈现详情

状态气泡提供最近检查或打卡时间。两页均可从三点菜单暂停和恢复，心跳可复制完整打卡地址，列表显示推送目标名称。新建和编辑沿用共享弹窗，说明收进 ⓘ，保存、删除、暂停、恢复、复制和手动检查均有反馈

## 截图

使用 Chromium 与本地 D1 测试数据，覆盖 1440 × 900 和 390 × 900。截图目录按页面、宽度、主题和界面状态命名

| 页面 | 宽度 | 主题 | 改前列表 | 改后列表 |
| --- | --- | --- | --- | --- |
| monitors | 1440 | light | [改前](docs/monitor-polish/before/monitors-1440-light-list.png) | [改后](docs/monitor-polish/after/monitors-1440-light-list.png) |
| monitors | 1440 | dark | [改前](docs/monitor-polish/before/monitors-1440-dark-list.png) | [改后](docs/monitor-polish/after/monitors-1440-dark-list.png) |
| monitors | 390 | light | [改前](docs/monitor-polish/before/monitors-390-light-list.png) | [改后](docs/monitor-polish/after/monitors-390-light-list.png) |
| monitors | 390 | dark | [改前](docs/monitor-polish/before/monitors-390-dark-list.png) | [改后](docs/monitor-polish/after/monitors-390-dark-list.png) |
| heartbeats | 1440 | light | [改前](docs/monitor-polish/before/heartbeats-1440-light-list.png) | [改后](docs/monitor-polish/after/heartbeats-1440-light-list.png) |
| heartbeats | 1440 | dark | [改前](docs/monitor-polish/before/heartbeats-1440-dark-list.png) | [改后](docs/monitor-polish/after/heartbeats-1440-dark-list.png) |
| heartbeats | 390 | light | [改前](docs/monitor-polish/before/heartbeats-390-light-list.png) | [改后](docs/monitor-polish/after/heartbeats-390-light-list.png) |
| heartbeats | 390 | dark | [改前](docs/monitor-polish/before/heartbeats-390-dark-list.png) | [改后](docs/monitor-polish/after/heartbeats-390-dark-list.png) |

[改前截图目录](docs/monitor-polish/before) 与 [改后截图目录](docs/monitor-polish/after) 均包含每组的菜单（`-menu.png`）、表单（`-form.png`）和下拉框（`-select.png`）。改后目录另附状态气泡（`-status.png`）

## 验证

- Chromium 检查两页在各尺寸和主题下的列表、菜单、表单、状态气泡和下拉框，确认页面无横向溢出，下拉向下且勾选在右
- Chromium 通过本地 API 验证两页暂停、恢复、新建和删除，验证心跳剪贴板写入
- `pnpm exec tsc --noEmit` 通过，零错误
- `pnpm build` 在相同源码的隔离目录通过，保留其他模块原有的 lint 警告
- 全量 Vitest 通过，80 个文件、902 个测试

Vibe 预检未找到 `dsflash-api` 模型别名，改用当前 Codex 会话直接实现。首次 `pnpm install` 已安装依赖，pnpm 12 提示忽略部分构建脚本。后续验证使用本地已安装依赖

DONE
