# OnPush microcopy

## components/confirm-delete-dialog.tsx

- `` 确认删除 `` → `` 删除 ``
- `` 确认 `` → `` 删除 ``

## components/channel-dialog.tsx

- `` 确定要删除通知渠道 ${channel?.name} 吗？此操作无法撤销 `` → `` 删除通知渠道「${channel?.name}」？引用它的推送接口、追踪和通道绑定将不再通过它推送，无法恢复 ``
- `` title: "删除失败", `` → `` title: "删除失败", description: "未删除，请稍后重试", ``

## components/channel-table.tsx

- `` 确定要删除通知渠道 ${channelToDelete?.name} 吗？此操作无法撤销 `` → `` 删除通知渠道「${channelToDelete?.name}」？引用它的推送接口、追踪和通道绑定将不再通过它推送，无法恢复 ``
- `` title: '删除失败', `` → `` title: '删除失败', description: '未删除，请稍后重试', ``

## components/endpoint-table.tsx

- `` 确定要删除推送接口 ${endpointToDelete?.name} 吗？此操作无法撤销 `` → `` 删除推送接口「${endpointToDelete?.name}」？使用它的请求将无法再推送，无法恢复 ``
- `` description: "删除失败，请重试" `` → `` description: "未删除，请稍后重试" ``

## app/(console)/following/following-manager.tsx

- `` 确认删除追踪「${stripPlatformSuffix(f.name)}」？ `` → `` 删除追踪「${stripPlatformSuffix(f.name)}」？已见记录一并删除，之后不再推送新条目，无法恢复 ``
- `` feedback.failed("删除失败", errorText(e, "请稍后重试")) `` → `` feedback.failed("删除失败", errorText(e, "未删除，请稍后重试")) ``

## app/(console)/integrations/integrations-manager.tsx

- `` "轮换密钥后需要同步更新第三方平台的 webhook 密钥，确认轮换？" `` → `` `轮换「${i.name}」的密钥？旧密钥立即失效，第三方平台需同步更新 webhook 密钥` ``
- `` 确认删除集成「${i.name}」？ `` → `` 删除集成「${i.name}」？该 webhook 地址将不再接收推送，无法恢复 ``
- `` 还没有 Webhook 集成 `` → `` 还没有 Webhook 集成，点击右上角新建一个 ``
- `` feedback.failed("删除失败", errorText(e, "请稍后重试")) `` → `` feedback.failed("删除失败", errorText(e, "未删除，请稍后重试")) ``

## app/(console)/mcp-keys/mcp-keys-manager.tsx

- `` 确认删除密钥「${item.name}」？删除后立即失效 `` → `` 删除密钥「${item.name}」？使用它的客户端立即失去访问，通道绑定一并失效，无法恢复 ``
- `` feedback.failed("删除失败", errorText(e, "请稍后重试")) `` → `` feedback.failed("删除失败", errorText(e, "未删除，请稍后重试")) ``
- `` 重置密钥失败", data.error || "请稍后重试 `` → `` 重置密钥失败", data.error || "旧密钥仍可用，请稍后重试 ``

## app/(console)/monitors/heartbeats/heartbeats-manager.tsx

- `` 删除「${h.name}」？ `` → `` 删除心跳「${h.name}」？之后不再接收漏报通知，无法恢复 ``

## app/(console)/monitors/monitors-manager.tsx

- `` 删除「${m.name}」？ `` → `` 删除健康检查「${m.name}」？检查记录与故障记录一并删除，之后不再通知，无法恢复 ``

## app/(console)/schedules/schedules-manager.tsx

- `` "确认删除这条定时推送？" `` → `` `删除定时推送「${s.title || s.content.slice(0, 20)}」？尚未发送的推送不会再发送，无法恢复` ``
- `` 还没有定时推送 `` → `` 还没有定时推送，点击右上角新建一个 ``
- `` feedback.failed("删除失败", errorText(e, "请稍后重试")) `` → `` feedback.failed("删除失败", errorText(e, "未删除，请稍后重试")) ``

## app/(console)/push-history/push-history-manager.tsx

- `` 确认清空 `` → `` 清空推送历史 ``
- `` 确定要清空全部推送历史吗？此操作无法撤销 `` → `` 清空全部推送历史？不受当前筛选影响，无法恢复 ``
- `` 清空 `` → `` 清空历史 ``
- `` feedback.failed("清空失败", errorText(e, "请稍后重试")) `` → `` feedback.failed("清空失败", errorText(e, "未清空，请稍后重试")) ``
- `` text="暂无推送历史" `` → `` text={ sourceType === "all" && channel === "all" && ok === "all" ? "还没有推送历史，推送后记录会出现在这里" : "没有符合筛选的推送历史，调整筛选可查看其他记录" } ``

## app/(console)/profile/profile-manager.tsx

- `` 解绑后将无法使用 GitHub 登录，确定继续 `` → `` 解绑后将无法使用 GitHub 登录，其他登录方式不受影响 ``

## app/(console)/mcp-keys/mcp-keys-table.tsx

- `` 暂无 MCP 密钥 `` → `` 还没有 MCP 密钥，点击右上角新建一个 ``

## app/(console)/mcp-keys/channel-bindings.tsx

- `` 暂无通道绑定 `` → `` 还没有通道绑定，发送者用绑定码绑定后会出现在这里 ``
- `` feedback.failed("撤销失败", errorText(e, "请稍后重试")) `` → `` feedback.failed("撤销失败", errorText(e, "未撤销，绑定仍有效，请稍后重试")) ``

## app/(console)/following/following-form-dialog.tsx

- `` 暂无条目 `` → `` 还没有抓到条目 ``

## components/channel-form/weixin-fields.tsx

- `` 会话尚未就绪。请让收件人先发一条消息，再点「刷新会话」 `` → `` 会话尚未就绪，请让收件人先发一条消息，再点「刷新会话」 ``
