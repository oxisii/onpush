# REPORT-REPORT-TABS

分支 `feat/report-tabs`（工作树 `/data/workspace/onpush-report-tabs`，基底 origin/main `3f0cc17`）。交付系统设置报告区每日/每周双页切换、个人设置卡片自适应高度排布、头像上限 2MB 加前端压缩缩放。

## 报告双页切换（19:41 截图定）

- `app/(console)/settings/settings-manager.tsx`：报告区改为 `Tabs`（`components/ui/tabs.tsx`，Radix tabs 依赖已在），默认「每日」
- 每日页只放系统日报开关、推送时间、目标通道；每周页只放每周报告开关、发送星期与时间、目标通道，不再上下堆叠
- `TabsList` 走既有全宽写法（`w-full` + 触发项 `flex-1`，同 `components/function-selector.tsx`），两页等分整行，桌面 215px/项、390px 下 160px/项
- 未保存修改语义不变：`daily` / `weekly` 状态仍在上层组件，切页只切渲染，`save` 一次提交两者，与原有保存逻辑一致
- 未写解释性注释；新增可见文案仅「每日」「每周」，无句号

## 个人设置卡片自适应高度（19:42 截图定）

- `app/(console)/profile/profile-manager.tsx`：`SettingsGrid` 的等宽两列行排布换成两列瀑布流——左侧「个人资料 + 登录方式」，右侧「密码 + 活跃会话」，`flex flex-col gap-4 lg:flex-row lg:items-start`，移动端单列顺序为资料 → 登录方式 → 密码 → 活跃会话
- 留白取消：改前行高取两卡最大值（个人资料 334 / 密码 250），密码卡下方空 84px，且登录方式、活跃会话占满整行；改后每卡按自身高度紧排（350 / 138 | 250 / 152），中途无空洞，仅底部呈瀑布式参差
- 「登录方式」脱离整行后不再用 `columns={2}`（半宽下两列挤），行标签与内容改为单列对齐
- 活跃会话卡变半宽后会话信息换行显示，去掉该行 `truncate`，不再截断「最近活跃」时间

## 头像 2MB 与前端压缩

- `lib/avatar.ts`：新增 `AVATAR_MAX_BYTES`（2MB 选图上限）、`AVATAR_SIZE`（256）、`AVATAR_MIME_TYPES` / `isAvatarMimeType`、`avatarCropRect`（居中正方形裁剪的纯函数，可测）；服务端 `parseAvatarDataUrl` 的 data URL 字符上限保持 400KB，超限文案改「图片过大，请换一张」
- `lib/avatar-image.ts`（新）：`prepareAvatarImage` 先用 `createImageBitmap` 解码（失败回落 `Image` + objectURL），按 `avatarCropRect` 居中裁方形、缩到 256×256、白底、JPEG 0.86 输出 data URL；先校验 MIME 与 2MB 上限
- `profile-manager.tsx`：`uploadAvatar` 由 FileReader 直传改为 `prepareAvatarImage`，按钮「上传图片」按最短名词改「上传」；说明文案同步为「支持 PNG、JPEG 或 WebP，不超过 2MB，上传时自动压缩裁剪；重新绑定 GitHub 会恢复 GitHub 头像」
- 服务端接口与校验未动，仍做 base64 长度、魔数（PNG/JPEG/WebP）校验，压缩后的 256px JPEG 落在同一预算内

## 测试

- `tests/user-profile.test.ts`：超限文案断言更新为「图片过大，请换一张」；新增 `avatarCropRect` 三例（横图/竖图/正方形）与头像参数三例（2MB 上限大于 400KB 存储预算、边长为 256、MIME 白名单），共 +6 例

## 验证

- `tsc --noEmit` 0 错误
- `next build`（即 `pnpm build`）通过，路由表正常，`/profile` 8.92 kB、`/settings` 14.4 kB
- `vitest run` 77 文件 862 例全过
- 真浏览器（headless Chromium + CDP，`pnpm dev` 本地 D1）实测，截图存 `/tmp/rt-shots/`：
  - 报告双页：`settings-1280-light-daily/light-weekly`、`settings-1280-dark-daily/dark-weekly`、`settings-390-light-daily/light-weekly`、`settings-390-dark-daily/dark-weekly`；真鼠标点击切页后 `data-state` 与 `tabpanel` 内容均只含该报告字段（每日＝系统日报/推送时间/目标通道，每周＝每周报告/发送星期与时间/目标通道）
  - 未保存修改不丢：日报告开关置开、时间改 07:30、每周星期选周三，切到另一页再切回，三处值全部保留，且未点保存
  - 个人设置：`profile-before-1280-light`（改前留白）、`profile-final-1280-light/dark`、`profile-final-390-light/dark`；深浅色面板、边框、控件协调，390px 下 `scrollWidth === innerWidth === 390`，无横向溢出
  - 头像：1.8MB JPEG 选图 → 压缩后 data URL 44,063 字符、渲染 256×256、入库 `data:image/jpeg;base64,...`（截图 `avatar-success`）；2.3MB 选图 → 提示「头像更新失败 / 图片过大，请控制在 2MB 以内」（`avatar-too-big2`）；GIF → 提示「仅支持 PNG、JPEG 或 WebP 图片」（`avatar-gif`）

## 备注

- 两处提交：`7450b2d` 报告双页切换、`51e6c7a` 个人设置瀑布排布与头像压缩；已推 `origin/feat/report-tabs`，未合 main、未部署
- 移动端个人设置卡片顺序变为资料 → 登录方式 → 密码 → 活跃会话：瀑布流按列包裹，移动端按列展开；若要保持密码紧跟资料，需要把某列换成行内网格，桌面必留空洞，故按留白优先
- `next lint` 在本机跑不起来：`eslint-config-next` 缺 `eslint-plugin-react-hooks`（环境既有问题，与本次改动无关），改用 `tsc --noEmit` 兜底
- 本地 `.env`、`.dev.vars`、`.wrangler` 均在 `.gitignore` 内，未提交；本地 D1 测试账号 `roye` 仅存在于本地库

DONE
