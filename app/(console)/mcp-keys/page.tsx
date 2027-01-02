import { getValidSession } from "@/lib/auth-guard"
import { redirect } from "next/navigation"
import { getDb } from "@/lib/db"
import { isOwnerUser } from "@/lib/owner"
import { PageHeader } from "@/components/shell/page-header"
import { McpKeysManager } from "./mcp-keys-manager"
import { ChannelBindings, type ChannelBindingItem } from "./channel-bindings"

export const dynamic = "force-dynamic"

export default async function McpKeysPage() {
  const session = await getValidSession()
  if (!session?.user?.id) redirect("/login")
  const db = getDb()
  if (!(await isOwnerUser(db, session.user.id))) redirect("/endpoints")
  const list = await db.query.mcpKeys.findMany({
    orderBy: (k, { desc }) => [desc(k.createdAt)],
  })
  const userId = session.user.id
  const userChannels = await db.query.channels.findMany({
    where: (c, { eq }) => eq(c.userId, userId),
  })
  const channelById = new Map(userChannels.map((c) => [c.id, c]))
  const bindings = await db.query.channelKeyBindings.findMany()
  const keys = await db.query.mcpKeys.findMany()
  const keyById = new Map(keys.map((k) => [k.id, k]))
  const bindingList: ChannelBindingItem[] = bindings
    .filter((b) => channelById.has(b.channelId))
    .map((b) => {
      const channel = channelById.get(b.channelId)!
      const key = keyById.get(b.mcpKeyId)
      return {
        id: b.id,
        channelId: b.channelId,
        channelName: channel.name,
        channelType: channel.type,
        senderId: b.senderId,
        mcpKeyId: b.mcpKeyId,
        mcpKeyName: key?.name ?? "（密钥已删除）",
        tier: key?.tier ?? null,
        keyEnabled: key?.enabled ?? false,
        createdAt: b.createdAt,
      }
    })
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))

  return (
    <div>
      <PageHeader
        title="MCP 密钥"
        description="AI 客户端推送与管理"
        details="用于 AI 客户端以 MCP 模式（POST /mcp，Authorization: Bearer <key>）接入查询、推送与管理，新建默认只读。权限分只读与修改两类：只读（readonly）仅查追踪、通知历史及服务/监控/渠道/心跳状态，不可推送与写入；修改·推送（push）仅发推送与基础渠道/监控列表；修改·全部（full）具备全部查询、推送与管理功能；渠道内可用密钥的一次性绑定码把能力绑定到发送者"
      />
      <McpKeysManager
        initial={list.map((k) => ({
          id: k.id,
          name: k.name,
          tier: k.tier,
          enabled: k.enabled,
          createdAt: k.createdAt,
          hasKeyValue: Boolean(k.keyValue),
        }))}
        userName={session.user.name ?? session.user.username ?? ""}
      />
      <ChannelBindings initial={bindingList} />
    </div>
  )
}
