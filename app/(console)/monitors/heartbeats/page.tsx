import { getValidSession } from "@/lib/auth-guard"
import { redirect } from "next/navigation"
import { getDb } from "@/lib/db"
import { heartbeats } from "@/lib/db/schema/monitors"
import { endpoints } from "@/lib/db/schema/endpoints"
import { eq } from "drizzle-orm"
import { PageHeader } from "@/components/shell/page-header"
import { HeartbeatsManager } from "./heartbeats-manager"

export const dynamic = "force-dynamic"

export default async function HeartbeatsPage() {
  const session = await getValidSession()
  if (!session?.user?.id) redirect("/login")
  const userId = session.user.id
  const db = getDb()
  const [list, endpointList] = await Promise.all([
    db.query.heartbeats.findMany({
      where: eq(heartbeats.userId, userId),
      orderBy: (h, { desc }) => [desc(h.createdAt)],
    }),
    db.query.endpoints.findMany({ where: eq(endpoints.userId, userId) }),
  ])

  return (
    <div>
      <PageHeader
        title="心跳监控"
        description="按计划接收打卡，漏报时发送通知"
      />
      <HeartbeatsManager
        initial={list}
        renderedAt={Date.now()}
        endpoints={endpointList.map((e) => ({ id: e.id, name: e.name }))}
      />
    </div>
  )
}
