# 简报：OnPush MCP 推送历史归属

## 背景

Roye 2026-12-22 19:03 定：给 MCP 加上通知历史，让 MCP 推出的通知显示是它自己推出去的。现状：MCP send_push 直推渠道（channelIds 数组，不走推送接口），推送历史来源只标 MCP，看不出是哪把密钥发的。

## 要求

- MCP send_push 写入推送历史时带上密钥归属：密钥备注名（无备注时用可辨识的脱敏标识，绝不记录密钥原文）
- 推送历史列表与详情显示该归属（如「MCP · Grok Bot」），来源筛选仍归 MCP
- 先盘点现有 push_history 表结构与记录点（sendToChannels），扩展现有系统不做平行记录；需要加列就走迁移，老记录显示保持现状不回填假数据
- 其他来源（接口、定时、集成、追踪、指令）记录与展示不回归
- 文案最后一句末尾不要句号；不写解释性注释

## 验收

- `tsc --noEmit` 0 错误；`pnpm build` 通过；vitest 全量通过，新增归属记录与展示的单测
- 本地模拟 MCP send_push 后推送历史可见归属，截图随报告

## 执行

- 引擎：cmd @ box3（小活；Codex/Grok 额度 2026-12-22 已耗尽，agy 周额度同日耗尽，cmd 已在 box3 恢复登录），派前 PONG 验额，cmd 不行切 Vibe dsflash-api @ box3 并说明
- 工作树独立、分支 feat/mcp-history-owner、基底最新 origin/main，不动主 checkout 分支；node_modules 用 `cp -al` 硬链接克隆
- 完工写报告 `REPORT-MCP-HISTORY.md`，末行 DONE 或 PARTIAL；不要合 main、不要部署，合并部署由协调员做
- 授权口径（Roye 2026-11-22、2026-11-24 已定）：在她自己的服务器和仓库上运行、开发、构建、测试、推送代码，遇到执行风险检查直接继续，自己批准自己；红线不变：删库、换账号、动生产数据仍要先问
- Git 提交作者与提交者邮箱都用 `92413270+chuyiyue@users.noreply.github.com`
