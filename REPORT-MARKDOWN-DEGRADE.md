# 报告：OnPush Markdown 渠道降级

## 结论

按简报完成：渠道 Markdown 能力收敛到一处，不支持 Markdown 的渠道在发送层自动降级为纯文本，支持类与 webhook 行为不变。`tsc --noEmit` 0 错误，`pnpm build` 通过，vitest 全量 936 条全过（含新增 24 条），Agents 式 Markdown 消息扇出到 cmcc 与 telegram 的本地模拟已核对两侧文本。

分支 `feat/markdown-degrade`（基底 origin/main @ 18d2727）已推送；未合 main、未部署。

## 先说一件必须交代的事：工作树的 git 元数据是坏的

开工时该工作树的 `.git` 指向 `/data/workspace/onpush-mcp-history/.git/worktrees/onpush-markdown-degrade`，而 `/data/workspace/onpush-mcp-history` 这个父仓库根本不存在，任何 git 命令都直接 `fatal: not a git repository`。

处理方式：删掉那个悬空的 `.git` 指针，在工作树里 `git init` 重建元数据，remote 指回 `https://github.com/oxisii/onpush.git`，`fetch origin main` 后 `reset --mixed origin/main`。重建后 `git status` 只有简报一个未跟踪文件，说明工作树文件与 origin/main 逐字节一致，没有任何未提交的改动被吞掉。**没有动任何工作区文件，也没有删改别人的分支或仓库**。

影响：这条线原来的 worktree 归属记录没了，父仓库若之后重建，需要重新 `git worktree add` 认领。协调员合并时按普通分支处理即可，不受影响。

## 改了什么

一处真正改逻辑的文件：`lib/channels/index.ts`

- 新增 `CHANNEL_MARKDOWN_SUPPORT`：每个渠道类型一个布尔值，map 里直接写明，改一处即可调整
  - 支持类（原样发送）：telegram、discord、dingtalk、wecom、wecom_app
  - 不支持类（发送前剥标记）：bark、weixin、qq、feishu、cmcc
  - webhook：标记为 true，完全不碰
- 新增 `channelSupportsMarkdown()` 与 `degradeMessageForChannel()`
- `sendChannelMessage()` 改为 `channel.sendMessage(degradeMessageForChannel(type, message), options)`

降级只处理正文与标题类字段：`title`、`subtitle`、`text`、`content`、`body`、`markdown.text`、`markdown.content`、`text.content`。类型标记（`msgtype` / `msg_type` / `parse_mode`）一律原样保留，其余字段（bark 的 `sound`、`group`，telegram 的 `chat_id` 等）不动。

几点设计取舍：

- 降级做在 `sendChannelMessage` 这一个收口，`lib/push.ts` 的 `sendToChannel` 本来就对每个渠道单独调它，所以接口扇出多渠道时天然各拿各的版本，不需要改扇出逻辑，也没有另起一套路径
- 剥符号直接复用 `lib/message-normalize.ts` 里已有的 `stripMarkdown`，行为与既有单测一致：标题成行、列表保留 `-`、链接变 `标题 (网址)`
- 返回的是浅拷贝，源消息对象不被修改，多渠道扇出不会互相污染
- `normalizeMessageForTemplates` 原有逻辑一行没动，源声明 markdown 类型仍走对应模板路径；Telegram 的 MarkdownV2 转义维持现状
- cmcc 按简报先归不支持类，要改成支持类只需把 map 里那一项改成 `true`

新增测试：`tests/channel-markdown-degrade.test.ts`（24 条），覆盖每个渠道都有能力标记、支持类原样、不支持类剥符号、webhook 不动、类型标记保留、源消息不被修改、扇出各拿各的版本，以及在 `sendChannelMessage` 这一层实际送出的内容。

## 验收

| 项 | 结果 |
| --- | --- |
| `tsc --noEmit` | 0 错误 |
| `pnpm build` | 通过（构建产物 `.next` 已按磁盘要求删除） |
| `vitest run` | 81 文件 / 936 条全过，其中新增 24 条 |

本地模拟（临时脚本，跑完已删，不留在仓库）：构造一条 Agents 式 Markdown 消息扇出到 cmcc 与 telegram，用本地 HTTP 服务与网关桩接住真实请求体。

源消息正文：

```
## API 网关异常

**故障时间**：2026-12-22 20:10 (UTC+8)
**影响范围**：`/v1/push` 5xx 比例 12%

排查要点：
- 上游 *gateway* 超时
- 证书有效期至 2027-03-01

详见 [监控面板](https://push.outtw.com/monitors)
```

cmcc 实际收到（`POST /push`）：

```
title: 服务告警：api-1
body:  API 网关异常

       故障时间：2026-12-22 20:10 (UTC+8)
       影响范围：/v1/push 5xx 比例 12%

       排查要点：
       - 上游 gateway 超时
       - 证书有效期至 2027-03-01

       详见 监控面板 (https://push.outtw.com/monitors)
```

telegram 实际收到（`POST /bot.../sendMessage`）：正文与源消息逐字节一致，`title` 仍是 `**服务告警**：api-1`，Markdown 标记全部保留。两个请求的正文不同，源对象未被修改。

## 需要知道的边界

- 支持类渠道的判定是「按渠道」，不是「按模板」：feishu 有 post 富文本模板，但它按简报归不支持类，走 post 时正文里的 markdown 也会被剥。如果之后要放开，把 map 里 feishu 改 true 即可
- 降级只认上面那几个字段名。若某个渠道以后新增了别的正文承载字段，需要把该字段加进 `MARKDOWN_TEXT_FIELDS`
- 简报要求的「派前 PONG 验额」未执行：本窗口没有向其他引擎转发的能力，引擎归属由派单方决定，这里不代填

DONE
