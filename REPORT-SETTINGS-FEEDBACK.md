# 设置页任务频率整理与保存气泡反馈

分支 `feat/settings-feedback`，未合并、未部署。任务频率区已按系统任务与通道保活分组，全站设置保存统一走气泡反馈。上一轮提交 `072a5c6` 完成主体功能，但其中的 toast 重构把气泡渲染到视口容器之外，实际不可见；本轮修好并做了真浏览器验证。

## 本轮修复

`072a5c6` 的 toaster 有两个问题，叠加后气泡完全看不到：

- 气泡节点渲染在 `ToastViewport` 外面。Radix 的视口是 `<ol>`，气泡必须是它的子节点才能注册、定位和接收滑动关闭，放外面就失去定位与动画
- `ToastViewport` 还被传了 `sr-only`，即便结构正确也会被视觉隐藏

改动：

- `components/ui/toaster.tsx`：气泡重新放进 `ToastProvider` 内、由 `ToastViewport` 承载；去掉 `sr-only`；保留 `ToastHost` 的挂载守卫，避免服务端渲染阶段访问 toast 状态
- `components/ui/toast.tsx`：视口补 `m-0 list-none` 抵消 `<ol>` 默认样式，加 `gap-2` 让多条气泡不粘连；响应式定位维持桌面右下、移动端贴底
- `app/layout.tsx`：使用 `ToastHost`

无障碍由 Radix 承担：视口 `role="region"` 加 `aria-label="Notifications (F8)"`，气泡根 `role="status"` 配 `aria-live="off"`，另有视觉隐藏的播报节点（错误类 `assertive`、其余 `polite`，`aria-atomic`）。旧的包装层 `role`/`aria-live` 是手写的，现在不需要。

## 验证

全部在本机 `next dev`（本地 D1 测试数据）加 Chromium 154 headless（CDP）上跑，未登录生产、未动生产数据。

静态检查：

- `pnpm exec tsc --noEmit`：0 错误
- `pnpm exec vitest run`：82 个文件、940 个测试全通过
- `pnpm build`：通过

浏览器实测（1440×1000 与 390×844，深浅两色，`deviceScaleFactor=2`）：

- 任务频率区只有「系统任务」与「通道保活」两组，10 个下拉；桌面下三列，控件宽度统一 120、高度 36，桌面 `scrollWidth === innerWidth === 1440`，390px 下 `390 === 390` 无横向溢出
- 点「保存」后气泡出现在桌面右下角、390px 下贴底居中，逐项断言：气泡为视口子节点、`visibility=visible`、`opacity=1`、中心点命中测试落在气泡内
- 实测几何：桌面气泡 `x=1044 y=930 w=380`，距右侧 16、距底部 16；390px 气泡 `x=16 y=774 w=358`，距底部 16
- 失败分支可见：保留天数填 0 后保存，红色气泡显示「保存失败 保留天数至少 1 天」

截图另做了像素级复核，确认深浅色确实生效（深色背景 `rgb(16,16,22)`、浅色 `rgb(251,251,251)`），且气泡区域确实绘制了内容（深色气泡 `rgb(38,38,51)`、浅色带 `rgb(228,228,228)` 边框、失败气泡 `rgb(251,44,54)`）。

截图位于 [docs/settings-feedback](docs/settings-feedback)，几何与断言原始数据见 [verification.json](docs/settings-feedback/verification.json)：

| 场景 | 浅色 | 深色 |
| --- | --- | --- |
| 设置页 1440 | [settings-desktop-light](docs/settings-feedback/settings-desktop-light.png) | [settings-desktop-dark](docs/settings-feedback/settings-desktop-dark.png) |
| 任务频率 1440 | [taskfrequency-desktop-light](docs/settings-feedback/taskfrequency-desktop-light.png) | [taskfrequency-desktop-dark](docs/settings-feedback/taskfrequency-desktop-dark.png) |
| 设置页 390 | [settings-390-light](docs/settings-feedback/settings-390-light.png) | [settings-390-dark](docs/settings-feedback/settings-390-dark.png) |
| 任务频率 390 | [taskfrequency-390-light](docs/settings-feedback/taskfrequency-390-light.png) | [taskfrequency-390-dark](docs/settings-feedback/taskfrequency-390-dark.png) |
| 保存气泡 1440 | [toast-desktop-light](docs/settings-feedback/toast-desktop-light.png) | [toast-desktop-dark](docs/settings-feedback/toast-desktop-dark.png) |
| 保存气泡 390 | [toast-390-light](docs/settings-feedback/toast-390-light.png) | [toast-390-dark](docs/settings-feedback/toast-390-dark.png) |
| 失败气泡 1440 | [toast-desktop-failure](docs/settings-feedback/toast-desktop-failure.png) | — |

## 已知限制

- 本地登录用本地 D1 里的测试账号（密码已重置为本机专用值），仅用于截图，未提交任何密钥
- 移动端气泡贴底 16px 加安全区，未模拟浏览器底栏遮挡；如需避开底栏可再抬高
- 浏览器预览对重复图片路径会返回旧内容，因此本轮结论以 CDP 断言与 PNG 像素解码为准，不以预览图判断

DONE
