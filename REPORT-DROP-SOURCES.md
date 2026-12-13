# REPORT-DROP-SOURCES：下线不可用追踪来源

分支 `fix/drop-unavailable-sources`，基底 origin/main（29fc433）。五个持续不通的来源（APKPure、深圳台风网、Outage.Report、IPSW.me、MIUI）从表单、枚举选项、MCP 与指令入口彻底移除，不留置灰标注。未合 main、未部署，合并部署由协调员做。

## 改了什么

**枚举与路由**
- `RSSHUB_TARGETS` 去掉 `apkpure` / `typhoon121` / `outagereport` / `ipsw` / `miui`，新建、改源的 zod 枚举随之只剩 14 个可用目标
- `rsshub-sources.ts` 删掉五个来源定义、`unavailable` 标记、`selectableRsshubSources` 与 `isRsshubTargetUnavailable`（置灰机制整套拆掉，表单不再有灰选项与「（上游不可用）」文案）
- `rsshub.ts` 删掉四个解析函数、三个字段常量、`/121/weatherLive` 固定路由与 `SOURCE_PARSERS` 对应项；未知目标统一落到「未知的 RSSHub 追踪目标」

**三个入口**
- Web 表单：类型下拉 7 项（GitHub 新版本、RSS/Atom 订阅、Telegram 频道、YouTube 频道、应用更新、天气预警、新闻），来源下拉只剩保留的来源，选分类默认落在第一个来源
- Web API / MCP：`create_following` / `update_following` / `POST` / `PATCH` 的 `rsshubTarget` 枚举不含五个来源，传旧值直接被 zod 拒；原先的「上游不可用」拦截逻辑一并删除（已无对应分支）
- 指令：`following_create` 去掉不可用拦截，旧值走 `rsshubRoute` 报「追踪来源无效：未知的 RSSHub 追踪目标」

**存量追踪（可查看、可删除、不再拉取）**
- 新增 `lib/following/retired-sources.ts`：只用于识别五个下线目标，不参与新建
- 类型列显示「已下线来源」；这类行只留「删除」，不给「检查」「设置」「恢复」（表单无法为已下线目标回填字段，避免点开就坏）
- 不再拉取：`runFollowingSweep` 跳过这类行（不写库、不计失败），`checkFollowing` 入口直接返回「来源已下线，不再拉取」，手动检查、MCP `run_following` 与定时扫描都覆盖
- D1 无需迁移（`rsshub_target` 是 text 列，枚举只在类型层），回滚兼容

**测试**
- 删掉五个来源的路由用例与不可用标记用例，新增「已下线来源」3 条（不再有来源元数据、旧目标走未知目标报错、保留来源不受影响）
- `following-type-label` 增 1 条（存量行显示「已下线来源」），`following-sweep` 增 2 条（存量行不进本轮、手动检查不发请求不算失败）
- 字段拼拆用例原来借 MIUI 的三字段，改用 App Store 与路透，覆盖不变

## 生产是否有存量

- 协调员 2026-12-14 01:03 SGT 只读查询：生产 5 条追踪，为两条 Telegram 频道的 RSS、`chen08209/FlClash` GitHub、`DAMA`（rsshub appstore）、一条 RSS，**没有引用这五个来源的存量**
- 本轮无法直连生产 D1 复核：本机无 Cloudflare 凭据（`wrangler whoami` 未登录、无 `CLOUDFLARE_API_TOKEN`），未尝试登录或改动任何生产数据。要复核可跑：
  `wrangler d1 execute onpush --remote --command "select id,name,type,rsshub_target,status from followings where rsshub_target in ('apkpure','ipsw','miui','typhoon121','outagereport')"`
- 即使有存量也已按上面的口径兼容：列表可见、可删、不再拉取、不计失败

## 验收

- `tsc --noEmit` 0 错误
- `pnpm build` 通过（/following 13.1 kB）
- vitest 全量 78 个文件 879 条通过
- 真浏览器（Chromium + CDP 驱动本地 `open-next` preview 实例，1280px）逐项确认：
  - 类型下拉 7 项，无五个来源；应用更新 = App Store / Firefox / Android SDK Platform Tools；天气预警 = 香港天文台 / 日本气象厅 / 广东天气；新闻 = BBC / 路透 / Engadget / 9To5 / NHK
  - 无置灰项、无「（上游不可用）」文案
  - 构造一条 `rsshub_target=apkpure` 存量行（本地 D1）：列表类型列显示「已下线来源」，操作只有「删除」；点删除后行消失、库里计数归零
- 本环境已知问题（与本次改动无关）：本地 `open-next` preview 下 middleware 的 `auth()` 取不到会话，控制台路由 307 回 /login（同一 cookie 走 API 路由正常）。为跑真浏览器验收临时在该处放行并已还原，`git status` 无 middleware 改动
- 用户可见文案：新增的「已下线来源」「来源已下线，不再拉取」无结尾句号；未加解释性注释

DONE
