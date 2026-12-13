# REPORT-NL-PUSH：自然语言指定渠道推送与意图扩展

分支：`feat/nl-channel-push`（基底 origin/main f7e9776），提交 01cefac，已 push 到远端。未合 main，未部署。

## 改动概览

- `lib/commands/parser.ts`：指令集扩展到 28 个（新增 push、history、channels、report_settings、监控/心跳/追踪/定时建改删、渠道启停等）；`/test` 可带渠道名参数（如 `/test 个人微信`）；新增待确认语的判定（确认/取消）。
- `lib/commands/resolve.ts`（新）：渠道按名称/类型模糊匹配（含 微信/飞书/TG/CMCC 等类型别名），监控/心跳/追踪/定时按名称模糊匹配。
- `lib/commands/ai.ts`：AI 输出结构新增 channel/text/target/params，只做意图与参数识别。
- `lib/commands/context.ts`：系统提示词覆盖全部新意图并附口语示例（含截图原句「给个人微信渠道发一条测试通知」），不写权限规则；上下文补充渠道类型、心跳、推送接口、定时列表。
- `lib/commands/manage.ts`（新）：新意图的执行实现（指定渠道测试/推送、历史、渠道列表、报告设置、监控/心跳/追踪/定时 CRUD、渠道启停、静默指定渠道）。
- `lib/commands/store.ts`：破坏性操作待确认存储（5 分钟有效，按渠道+发送者隔离）。
- `lib/commands/binding.ts`：档位硬校验——全部档可用管理类，推送档只推送（test/push）与只读（history/channels/report_settings）；删除/停用/取消定时列为破坏性操作。
- `lib/commands/engine.ts`：破坏性操作先回复确认再执行（回复「确认」执行、「取消」放弃）；识别失败仍走未识别精简回复与菜单冷却。
- `lib/commands/execute.ts`：分发新指令，test/mute 支持指定渠道名。

## 验收结果

- `tsc --noEmit`：0 错误
- `pnpm build`：通过（exit 0）
- `vitest run`：77 文件 856 例全量通过，其中新增 `tests/nl-channel-push.test.ts` 19 例，覆盖指定渠道识别、模糊匹配、多命中/无命中澄清、档位校验、破坏性确认（含取消）、管理类意图、提示词不含权限规则，以及 Telegram 模拟入站实测截图原句可识别并发送
- 用户可见新文案末句均不以句号结尾；新增代码无解释性注释
- 提交作者与提交者邮箱均为 92413270+chuyiyue@users.noreply.github.com；未使用 git add -A，git status 不含 node_modules

DONE
