# OnPush 日期版本号交付报告

## 改动与机制

- `scripts/release-version.mjs` 按 `Asia/Singapore` 取 `YY.MM.DD`。它从当日有效的 `vYY.MM.DD.x` Git 标签中取最大序号加一，首个序号为 `1`。`RELEASE_DATE=YY.MM.DD` 可覆盖日期。
- `.github/workflows/deploy.yml` 在现有生产部署并发组内获取完整历史和最新标签。每次构建共用一份日期版、完整 commit hash 和新加坡 ISO 8601 时间（`+08:00`）。时间在构建前采集，算号使用同一时刻。
- `lib/version.ts` 同时供系统设置和健康检查使用。设置页在标题旁显示「版本 YY.MM.DD.x」。匿名 `GET /api/health` 返回 `{ ok, version, commit, deployedAt }`，使用动态路由。现有中间件已排除 `/api/`。本地默认值为 `version: "dev"`、`commit: "dev"` 和 `deployedAt: null`。
- `scripts/deploy.ts` 在 `RELEASE_VERSION` 存在时给 Wrangler 传入 `vYY.MM.DD.x` 标签及 `APP_VERSION`、`COMMIT`、`DEPLOYED_AT`。部署成功后，工作流用仓库的 `GITHUB_TOKEN` 推送 Git 标签。同提交的已有标签会跳过，标签冲突或推送失败会将工作流标为失败。该令牌推送的标签不会再次触发工作流。[GitHub Actions 触发规则](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/trigger-a-workflow)
- `package.json` 的版本保留为 `0.3.0`。

## 验证

- `corepack pnpm@9.15.9 test` 通过，85 个文件共 949 项测试。其中 5 项新增测试覆盖首发、序号间隔、无效标签、两位序号和新加坡午夜补零。
- `corepack pnpm@9.15.9 exec tsc --noEmit` 和 `git diff --check` 通过。
- CLI 验证 `RELEASE_DATE` 覆盖与新加坡午夜日期。隔离的本地 Next 开发服务通过匿名 HTTP 请求验证 `/api/health`，默认值和注入值均返回 HTTP 200 JSON。
- 使用替身命令验证了工作流的环境注入、正常推送、同提交跳过、标签冲突和推送报错，以及 Wrangler 在本地模式与发布模式下收到的参数。锁定版本的 `wrangler deploy --help` 确认支持 `--tag` 和 `--var`。[Wrangler deploy 参数](https://developers.cloudflare.com/workers/wrangler/commands/workers/#deploy)

## 待验证与故障处理

- GitHub 拒绝了 `feat/date-version` 的推送。当前账号的 OAuth 凭据缺少更新 `.github/workflows/deploy.yml` 所需的 `workflow` 范围，提交保存在本地分支。
- 完整 Next 构建和真实 Cloudflare 发布由合入后的 CI 验证。
- 如果 Worker 已上线但 Git 标签推送失败，工作流会报告版本和对应提交。协调员须在下一次部署前补推该标签，否则基于远端标签的算号会再次选中该序号。
