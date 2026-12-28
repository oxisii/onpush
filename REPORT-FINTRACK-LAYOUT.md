# OnPush FinTrack 布局优化

基线 `origin/main`（`1d664ab`）。开发分支 `task/fintrack-layout`，独立 worktree 为 `/data/workspace/onpush-fintrack`。

## 页面与共享组件盘点

| 范围 | 页面 | 原共享入口及本次处理 |
| --- | --- | --- |
| 控制台外壳 | 所有 `app/(console)` 页面 | `AppShell`、`nav`、`PageHeader`、`UserNav`。统一侧栏、移动底栏、面包屑和标题 |
| 通知记录 | `/channels`、`/push-history` | 渠道与历史原来各自输出表格。本次共用 `RecordList`、`RecordCard`、`PanelHeading`、空态与徽章 |
| 推送与监控 | `/endpoints`、`/schedules`、`/monitors`、`/monitors/heartbeats`、`/following` | `TablePanel`、`Table`、`MonitoringTable`、行标题、元数据、行操作和工具栏。共享面板与表格样式覆盖密集列表 |
| 集成 | `/integrations`、`/mcp-keys`（含渠道绑定） | 复用 `TablePanel`、行操作、对话框与徽章 |
| 设置 | `/settings`、`/profile` | `SettingsGrid`、`SettingsSection`、`SettingsRow`、`SettingsField`、`Tabs`。设置区复用 `PanelHeading`，表单对齐到左右列 |
| 公共入口 | `/`、`/login`、`/register`、`/status`、`not-found` | 重定向、认证外壳、服务状态及 404。共享标题和按钮样式覆盖现有调用 |
| 机器入口 | `app/api/**`、`/mcp`、`/hb/[id]`、`/bark/**`、`/[key]/[title]/[body]` | 路由处理器，无页面布局 |

横向复用的控件还包括 `Button`、`Select`、`DropdownMenu`、`StatusBadge`、`ChannelBadges`、`ChannelStatusChips`、`EmptyScreen`、`EmptyPanel` 与 `RowActions`。设置报告、推送示例和变量/函数共用 Radix `Tabs`。

## 规范落实

- 侧栏保留 OnPush 品牌、桌面折叠和窄桌面图标轨道。展开侧栏的分组支持键盘开关，chevron 随状态旋转，分组状态记在浏览器。子项有缩进、左连线、语义图标和选中胶囊。移动端用同一侧栏作为抽屉，从贴底快捷栏打开，支持 Escape 关闭。
- 渠道与追踪的数量来自当前用户记录。停用渠道和异常追踪显示红点，并提供辅助技术可读的数量。零条记录时省略侧栏徽章。
- 分组内页面显示组图标、灰色父级、分隔箭头及前景色当前页。系统设置、个人设置等独立入口省略面包屑。已有副标题的页面使用一行短描述，MCP 和追踪的原有长说明保存在提示中。
- 渠道与推送历史用共享底卡及记录卡，头部有图标、标题和真实结果数。历史已有清空操作收在区头菜单，渠道原有新增入口与每条记录的操作位于各自可用位置。卡片显示类目、真实状态、标题、主信息，分割线下显示标识或日期。推送历史初次请求使用同网格同结构的骨架。密集列表保持表格列与移动行摘要，设置区直接容纳表单，只有记录项使用内卡。
- 沿用 Eigengrau 与 Kumo 主题变量。宽桌面主区边距 36px，展开侧栏内边距 24px、分组间距 24px；面板圆角 18px、记录卡圆角 16px、卡间 16px，桌面卡内 24px，移动卡内 16px。面板使用细边框，记录卡无悬停投影。
- 文字按钮用胶囊，图标按钮使用圆角等宽高规格。标签页图标与文字共用胶囊激活样式。下拉默认向下并保留空间不足时的碰撞避让，选中标记在右。状态徽章常规高度 22px，空状态居中。系统设置与个人设置的行式字段横向对齐，原有新增与编辑对话框沿用各自字段结构。
- 本次以推送历史作为 FinTrack 列表入口。基线没有概览页，本次没有增加指标或趋势，也没有扩展订阅来源。基线已有的 GitHub、RSS/Atom 与既有 RSSHub 流程保留。历史默认保留 30 天，服务端接口和数据模型无变更。

## 截图与坐标

截图位于 `/data/workspace/shots-onpush-fintrack/before/` 和 `/data/workspace/shots-onpush-fintrack/after/`。每组 18 张 JPEG，覆盖 1280×900 和 390×844、浅色和深色、推送历史、渠道、设置、心跳监控。桌面侧栏随页面入镜，移动另有抽屉图。截图和验证脚本留在截图目录，未纳入 Git。

`capture.cjs` 对 DOM 测量并断言，原始结果为各自目录的 `measurements.json`。两主题测量一致。

| 量测项 | 1280 改前 | 1280 改后 | 390 改前 | 390 改后 |
| --- | ---: | ---: | ---: | ---: |
| 侧栏选中行高 | 40px | 42px | 44px | 44px |
| 选中圆角 CSS 值 | 10px | 9999px | 10px | 9999px |
| 主标题字号／高度 | 20／28px | 28／34px | 20／28px | 24／30px |
| 渠道徽章高度 | 20px | 22px | 20px | 22px |
| 渠道主面板圆角 | 12px | 18px | 12px | 18px |
| 历史记录卡间距 | 表格 | 16px | 表格 | 16px |
| 历史记录卡宽 | 表格 | 284px | 表格 | 324px |

## 验证

- `pnpm test` 全量通过，84 个文件、944 个用例。
- Chromium + Turbopack 本地 dev 登录验证。两个宽度下 11 个控制台页面均返回 200、渲染标题且无页面级横向溢出。验证侧栏真实计数、红点、分组与图标轨道记忆、移动抽屉、渠道查询与编辑菜单、历史筛选与详情、清空菜单入口、每周标签、默认保留期和下拉方向与右侧选中标记。历史清空、外部推送与测试发送未触发。
- 使用硬链接复用现有 `node_modules`。本地验证采用仓库示例配置、新建本地 D1 与合成记录，通过注册和密码登录进入工作台。开发时临时关闭 Wrangler remote bindings，验证后恢复 Next 配置。

## 代码提交

- `59815e7` 控制台导航和页面层级
- `740d2e1` 共享面板、记录卡与控件
- `be902c7` 主题初始化的水合处理

## 残留

生产部署由协调员处理，本任务未部署。真实外部渠道、云端绑定与生产 D1 未参与浏览器验证。开发截图基线可见 Next 开发指示器。
