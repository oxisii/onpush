# 系统设置布局验收

分支为 `feat/prompt-box-height`，基底为 `origin/main` 的 `8f70ce3`

- 桌面端的「AI 识别」和「报告」共享网格行高。自定义提示词输入框填满 AI 卡剩余空间，长文本在框内滚动，字数显示在框下。移动端复用同一组件，输入框高 144 CSS px，两卡纵向堆叠
- 「任务频率」标题改为「执行频率」。同一张卡内将 7 项系统任务和 3 项通道保活左右分组，精简字段和提示，统一下拉宽度及右边缘。窄屏按组纵向堆叠

## 验收

- `pnpm exec tsc --noEmit --incremental false` 零错误
- `pnpm build` 通过。首次构建被终止，改用内存盘存放临时构建产物后重试成功。构建仍报告仓库已有 ESLint 警告
- `pnpm exec vitest run --maxWorkers=2` 全量通过，82 个测试文件、940 项测试
- 真实 Chromium 登录本地 D1 实例，在 1440px 和 390px 视口检查深浅色、每日及每周报告。桌面两卡均为 278px 高，390px 视口下控件正常堆叠且页面无横向溢出。填入同一段 452 字符样例后，提示词在框内可滚动，滚动前后页面高度一致。各组下拉右边缘对齐
- 截图是设置页全页捕获，宽度标签对应浏览器视口，有纵向滚动时，截图画面裁去原生滚动条所占的 15px

| 视口 | 主题 | 改前 | 改后 |
| --- | --- | --- | --- |
| 1440px | 浅色 | [截图](docs/prompt-box/before-1440-light.png) | [截图](docs/prompt-box/after-1440-light.png) |
| 1440px | 深色 | [截图](docs/prompt-box/before-1440-dark.png) | [截图](docs/prompt-box/after-1440-dark.png) |
| 390px | 浅色 | [截图](docs/prompt-box/before-390-light.png) | [截图](docs/prompt-box/after-390-light.png) |
| 390px | 深色 | [截图](docs/prompt-box/before-390-dark.png) | [截图](docs/prompt-box/after-390-dark.png) |

DONE
