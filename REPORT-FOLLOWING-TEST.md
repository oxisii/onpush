# REPORT-FOLLOWING-TEST：追踪来源实测修复报告

分支 `fix/following-sources`，基底 origin/main（66f1829）。提交 b3a453e，已 push 到远端分支。未合 main、未部署，合并部署由协调员做。未打印、未提交任何访问密钥。

## 逐来源实测结果（rss.outtw.com 带钥，协调员 2026-12-14 00:56–01:03 SGT 限速逐个实测）

| 来源 | 路由 | 结果 | 处理 |
| --- | --- | --- | --- |
| Telegram 频道 | `/telegram/channel/:username` | 通（@qq_updatelog 20 条） | 保留 |
| YouTube 频道 | `/youtube/user`、`/youtube/channel` | 通（30 条） | 保留 |
| App Store（us） | `/apple/apps/update/us/:id` | 通（id1534690075 25 条） | 保留；默认地区改 us |
| Firefox | `/firefox/release/:platform` | 通（4 平台各 1 条） | 保留 |
| Android SDK Tools | `/android/platform-tools-releases` | 通（53 条） | 保留 |
| 香港天文台 | `/hko/earthquake` | 通（142 条） | 保留 |
| 日本气象厅 | `/jma/wxchart/:type` | 通（daily 39 / monthly 13） | 保留 |
| 广东天气 | `/tqyb/sncsyjxh` | 通（27 条） | 保留 |
| 9To5 | `/9to5/:subsite` | 通（mac 10 条） | 保留 |
| GitHub | `releases.atom` | 通（10 条） | 保留 |
| BBC | `/bbc`、`/bbc/world` | 抖动：首测 1102（Workers 限额）、重试 200 | 保留，代码侧加一次重试 |
| Engadget | `/engadget` | 抖动：首测 1102、重试 200（14 条） | 保留，同上 |
| 路透 | `/reuters/:category` | 抖动：world 上游 503、business 200 | 保留，同上 |
| NHK | `/nhk/news/:lang` | 抖动：zh 重试 200（29 条）、en 子请求超限 | 保留，同上 |
| App Store（cn/hk 单应用） | `/apple/apps/update/cn|hk/:id` | cn 区上游 404（该应用不在中国区）、hk 首测 1102 | 默认地区改 us，链接解析国家优先不变，创建时实测兜底 |
| APKPure | `/apkpure/versions/:pkg/:region` | 不通：上游 403 反爬 | 下线：UI 置灰标注，创建入口统一拦截 |
| IPSW.me | `/ipsw/index/:ptype/:pname` | 不通：单次调用子请求超限（26 秒后 503） | 下线：同上 |
| MIUI | `/miui/firmware/:device/:type/:region` | 不通：No firmware information returned（多代号均无数据） | 下线：同上 |
| 深圳台风网 | `/121/weatherLive` | 不通：上游 tf.121.com.cn 403 | 下线：同上 |
| Outage.Report | `/outagereport/:name/:count?` | 不通：上游 outage.report 403 | 下线：同上 |

路由拼接本身与 RSSHub 原仓库逐条核对过（上一批报告），本轮错误页 Route 模板与代码一致，无拼接问题。抖动类是实例 Workers 资源限额（1102 CPU / Too many subrequests），建议协调员在实例侧放宽限额或加缓存；持续不通类是上游反爬或无数据，代码侧只能下线选项。

## 生产现有 5 条追踪（协调员只读查询）分析

1. Resetnow.ai / 蓝点网 Telegram 频道（rss 直连实例路由）：last_pushed 正常，通的
2. QQ/TIM Update Log（rsshub telegram）：实测 200 有条目，通的
3. chen08209/FlClash（github）：通
4. DAMA - Auto Redact Privacy（rsshub appstore us）：**last_checked 滞后 41 小时不是调度跳过**。排查结论：检查调度只查 status=active（`lib/following/run.ts` runFollowingSweep），DAMA 在 12-11 23:25Z 前连续失败 5 次被自动暂停（appstore 路由当夜抖动），暂停期间不检查所以 last_checked 停在最后一次失败；用户 12-13 16:50Z 点了恢复（updated_at），resume 清了失败计数和 last_error 但不动 last_checked，所以快照时看到 41 小时旧值。恢复后下一轮扫描（≤5 分钟）即补查，appstore us 路由现在实测 200，应已恢复正常。**请协调员几分钟后复查 DAMA 的 last_checked 是否已推进；若仍不推进再升级排查**。新增 `tests/following-sweep.test.ts` 把这套语义钉住（active 到期才查、暂停/失效不查、恢复后立即补查）
5. 全部 5 条 status=active、无失败计数，与上面结论一致

## 代码改动（提交 b3a453e）

**保存前实测连通（不静默建）**
- Web API（POST /api/followings）与 MCP create_following 原本就有「先拉一次、失败不落库」，保留
- 指令路径（following_create）原来不拉取就建、也不记现状——首轮检查会把存量条目当新内容全推。补齐为同一规格：computeFollowingSource 后先 fetchInitialItems，拉不到回复「拉取不到该来源，未创建：原因」，成功才落库并 recordInitialItems（只记不推）
- 指令上下文接上 RSSHUB_BASE_URL/KEY 注入配置（engine → execute → manage），指令也能建 rsshub 追踪了

**错误明示**
- 拉取失败错误带 HTTP 状态与上游原因摘要（读失败响应体，JSON message 或去标签正文，截 160 字），如「拉取订阅失败（HTTP 503）：No firmware information returned」
- rsshub 创建失败错误带路由路径；rss 类 403 不再误报成 RSSHub 密钥问题；超时明示「拉取订阅超时（15 秒无响应）」
- 503/502/504 隔 1 秒重试一次再判定（只重试一次，不轰炸），覆盖 BBC/Engadget/路透/NHK 这类实例限额抖动
- resume 指令与 PATCH API 行为对齐：恢复时清失败计数与 last_error

**解析容错**
- BOM 与首部空白不再导致「不是有效订阅」误判
- 非法数字实体（如超范围码点）不再让整个解析崩溃（原来一个坏实体毁掉整个 feed）

**不可用来源下线（apkpure、ipsw、miui、typhoon121、outagereport）**
- `rsshub-sources.ts` 标记 `unavailable: true`；新建表单里置灰并标「（上游不可用）」，选分类时默认落在第一个可用来源；编辑已有此类追踪时提示建议换源或删除
- 三个创建入口统一拦截：Web API 400、MCP fail、指令明示，均「该来源上游已不可用，暂时不能新建」
- 保留在 RSSHUB_TARGETS 枚举里（D1 text 列无需迁移），上游恢复后去掉标记即可重新上架

**App Store 默认地区 cn → us**
- cn 区上游对大量应用 404（实测 id310633997 cn 503/us 正常），us 区覆盖面最广；粘贴应用链接时链接里的国家仍优先，手动填写仍可覆盖

## 验收

- `tsc --noEmit` 0 错误
- `pnpm build` 通过
- vitest 全量 78 个文件 879 条通过（新增 17 条：调度语义 4、解析容错 2、错误明示 5、抖动重试 3、不可用来源 2、指令创建成败路径 2——含既有 nl-channel-push 适配指令路径新增实测）
- eslint 本环境缺 eslint-plugin-react-hooks（node_modules 硬链克隆缺该可选依赖，与本批改动无关），未跑 lint；类型与构建已全过

## 待协调员处理（实例侧，代码侧已尽）

- 实例 Workers 限额抖动（1102 / Too many subrequests）：放宽限额或开路由缓存，BBC/Engadget/路透/NHK 的偶发失败即可消除
- appstore cn 区为按应用缺货（上游 404），非路由问题；用户建 cn 应用时创建实测会明确报错
- DAMA 恢复后复查 last_checked 推进情况（见上）
- 密钥相关配置未动、未外泄

DONE
