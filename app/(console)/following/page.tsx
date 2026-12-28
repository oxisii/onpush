import { getValidSession } from "@/lib/auth-guard"
import { redirect } from "next/navigation"
import { getCloudflareContext } from "@opennextjs/cloudflare"
import { getDb } from "@/lib/db"
import { channels } from "@/lib/db/schema/channels"
import { listFollowingsForUser } from "@/lib/db/queries"
import { readRsshubConfig } from "@/lib/following/rsshub-config"
import { eq } from "drizzle-orm"
import { PageHeader } from "@/components/shell/page-header"
import { FollowingManager } from "./following-manager"

export const dynamic = "force-dynamic"

export default async function FollowingPage() {
  const session = await getValidSession()
  if (!session?.user?.id) redirect("/login")
  const userId = session.user.id
  const db = getDb()
  const [followingList, channelList] = await Promise.all([
    listFollowingsForUser(db, userId),
    db.query.channels.findMany({ where: eq(channels.userId, userId) }),
  ])

  return (
    <div>
      <PageHeader
        title="追踪"
        description="订阅源与版本更新"
        details="关注 GitHub 新版本、RSS/Atom 订阅与 RSSHub 目标（Telegram / X / YouTube），默认每 15 分钟检查一次，可在设置里自定义频率，有新内容就推"
      />
      <FollowingManager
        initialFollowings={followingList}
        channels={channelList.map((c) => ({ id: c.id, name: c.name, type: c.type }))}
        initialRsshub={{ configured: readRsshubConfig(getCloudflareContext().env) !== null }}
      />
    </div>
  )
}
