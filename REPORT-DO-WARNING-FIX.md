# OnPush Durable Object 部署告警修复

PR [#107](https://github.com/oxisii/onpush/pull/107)，分支 `feat/do-export-warning-fix`。

## 根因

`opennextjs-cloudflare deploy` 在实际部署前调用 `getEnvFromPlatformProxy`。代理使用的本地 stub Worker 未导出 Durable Object 类，所以日志误报 `CmccGateway` 和 `QqGateway` 缺失。当前 `open-next.config.ts` 使用默认配置，未配置 incremental cache 和 tag cache，`populateCache` 无需写入。

## 改动文件

- `scripts/deploy.ts`、`package.json` 在 OpenNext 构建后使用 `OPEN_NEXT_DEPLOY=true` 执行 `wrangler deploy --keep-vars`。现有 cron 失败处理及 `SKIP_CRON_TRIGGERS` 语义保留。
- `tests/worker-deploy.test.ts` 检查默认 OpenNext 配置，并比较 Worker 的 DO 导出、Wrangler bindings 的 `class_name` 和 `exports` 键。
- `app/(console)/following/following-form-dialog.tsx`、`lib/commands/binding.ts`、`lib/commands/manage.ts` 删除未使用的导入及参数。
- `components/channel-badges.tsx`、`components/channel-status-chips.tsx` 在内容变化后重新测量，并在元素出现或移除时管理尺寸监听。
- `lib/mcp/tools/channels.ts` 修复 `update_channel` 直接用创建 schema 校验部分字段的问题。它用原渠道及请求字段校验最终状态，数据库只更新请求字段。配套用例在 `tests/mcp-channel-update.test.ts`。
- 本地 `.github/workflows/deploy.yml` 更新 checkout v7.0.1、setup-node v7.2.0 和 pnpm/action-setup v6.1.1。`.github/workflows/docker-publish.yml` 更新 checkout v7.0.1、login-action v4.8.0、metadata-action v6.2.0 和 build-push-action v7.4.0。6 个不同 Action 均使用 Node 24，使用 `gh api repos/<owner>/<repo>/git/ref/tags/<tag>` 解析并以对应标签的提交 API 核对完整 SHA。检查了 pnpm 9、Node 22、pnpm 缓存及 Docker 工作流现有输入的兼容性。

## 验证

| 命令 | 结果 |
| --- | --- |
| `CI=true npx -y pnpm@9 exec vitest run` | 84 个测试文件、944 个用例全部通过 |
| `CI=true npx -y pnpm@9 run lint --max-warnings 0` | 退出码 0，`No ESLint warnings or errors`。首次 lint 发现的 7 条 ESLint 警告已清零。Next.js 仍输出自身的 `next lint` 弃用及多 lockfile 提示 |
| `CI=true npx -y pnpm@9 exec opennextjs-cloudflare build --dangerouslyUseUnsupportedNextVersion` | 退出码 0，生成 `.open-next/worker.js` |
| `CI=true OPEN_NEXT_DEPLOY=true WRANGLER_SEND_METRICS=false npx -y pnpm@9 exec wrangler deploy --keep-vars --dry-run --outdir /tmp/onpush-dry2 --config wrangler.example.jsonc` | 退出码 0，无 DO 导出警告。通过 `rg` 确认 bundle 导出 `CmccGateway`、`QqGateway` 和默认导出，并包含 `scheduled` 处理器。临时目录已删除 |

## 待推送

GitHub 拒绝写入两个工作流，因为当前 OAuth 登录缺少 `workflow` 权限。部署修复、lint 修复、回归测试和本报告已推送到草稿 PR #107。工作流更新位于同名本地分支，补齐推送权限后可推送该提交。
