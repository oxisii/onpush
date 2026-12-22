# 简报：OnPush Markdown 渠道降级

## 背景

Roye 2026-12-22 晚批准方案并派到本窗口。Agents 接口规则已恢复并加 Markdown 增强（标题加粗、正文可写 Markdown）。缺口：`lib/message-normalize.ts` 已有 stripMarkdown，但只在源消息声明 markdown 类型且回退 text 模板时剥；msgtype=text、正文带 Markdown 的消息到不支持 Markdown 的渠道会原样露出星号。

## 方案（Roye 已批准）

1. 每个渠道类型标 Markdown 能力，一处可改：支持类 telegram、discord、dingtalk、wecom 原样发；不支持类 bark、weixin、qq、feishu、cmcc 纯文本发送前自动 stripMarkdown（剥符号保结构：标题成行、列表保留 -、链接变「标题 (网址)」）；webhook 不动
2. 降级做在发送层（sendChannelMessage / normalize 路径），不做在接口规则里，接口扇出多渠道时各拿降级版本
3. cmcc 先归不支持类，标记一处可改（她确认手机加粗后改支持类）
4. 不破坏现有行为：源声明 markdown 类型走对应模板路径保持原样；Telegram MarkdownV2 转义维持现状
5. 先盘点现有发送路径再动手，不另起一套；不写解释性注释；文案最后一句末尾不要句号

## 验收

- `tsc --noEmit` 0 错误；`pnpm build` 通过；vitest 全量通过，新增各渠道能力降级单测（支持类原样、不支持类剥符号、webhook 不动、扇出各版本）
- 本地模拟 Agents 式 Markdown 消息扇出到 cmcc 与 telegram 两类渠道，核对文本

## 执行

- 引擎：Vibe dsflash-api @ box3（cmd @ box3 已有 MCP 历史归属线并行，分散负载；Codex/Grok/agy 额度 2026-12-22 耗尽），派前 PONG 验额，不行切 cmd 并说明
- 工作树独立、分支 feat/markdown-degrade、基底最新 origin/main，不动主 checkout 分支；node_modules 用 `cp -al` 硬链接克隆；与 MCP 历史线改动面不同可并行，合并时注意冲突
- 完工写报告 `REPORT-MARKDOWN-DEGRADE.md`，末行 DONE 或 PARTIAL；不要合 main、不要部署，合并部署由协调员做
- 授权口径（Roye 2026-11-22、2026-11-24 已定）：在她自己的服务器和仓库上运行、开发、构建、测试、推送代码，遇到执行风险检查直接继续，自己批准自己；红线不变：删库、换账号、动生产数据仍要先问
- Git 提交作者与提交者邮箱都用 `92413270+chuyiyue@users.noreply.github.com`
