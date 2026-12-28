# OnPush 侧栏回退报告

Roye 2026-12-28 17:30 令侧栏改回 FinTrack 优化前形态，其余 FinTrack 改动保留。

## 改动

- 侧栏恢复 `1d664ab` 形态：分组静态标题、无折叠记忆、无子项缩进竖连线、无渠道与追踪计数红点、选中项恢复 10px 圆角（去胶囊）、侧栏内边距与分组间距恢复
- `app/(console)/layout.tsx` 去掉渠道与追踪计数查询，`nav.ts` 去掉 NavMetrics 类型（分组图标保留，面包屑在用）
- 保留：面包屑、大标题、移动底栏与抽屉关闭按钮、记录卡、表单、骨架等其余 FinTrack 改动

## 引擎

全部引擎额度耗尽或不可用（Codex box2/box3 无 credits、Grok box2 402 且 box1 免费额度开工即耗尽、cmd 无 credits、agy 额度约 2026-12-29 11:17 SGT 重置、Vibe 无密钥、dl 登录校验失败），由协调员在 box1 工作树直接实施。

## 验证

- tsc --noEmit 0 错误，pnpm build 通过，vitest 84 文件 944 例全过
- 本地 dev 加本地 D1 测试账号真浏览器截图，改前改后桌面与 390px、深浅色共 12 张在 docs/sidebar-revert
- 11 个控制台页面横向溢出为 0（改前全量、改后 8 页实测加 DOM 核实静态分组标题、无计数红点、面包屑保留）

DONE
