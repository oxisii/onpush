import { getValidSession } from "@/lib/auth-guard"
import { redirect } from "next/navigation"
import { getDb } from "@/lib/db"
import { monitors } from "@/lib/db/schema/monitors"
import { endpoints } from "@/lib/db/schema/endpoints"
import { eq } from "drizzle-orm"
import { PageHeader } from "@/components/shell/page-header"
import { MonitorsManager } from "./monitors-manager"

export const dynamic = "force-dynamic"

export default async function MonitorsPage() {
  const session = await getValidSession()
  if (!session?.user?.id) redirect("/login")
  const userId = session.user.id
  const db = getDb()
  const [monitorList, endpointList] = await Promise.all([
    db.query.monitors.findMany({
      where: eq(monitors.userId, userId),
      orderBy: (m, { desc }) => [desc(m.createdAt)],
    }),
    db.query.endpoints.findMany({ where: eq(endpoints.userId, userId) }),
  ])

  return (
    <div>
      <PageHeader
        title="健康检查"
        description="定期检查服务，故障和恢复时发送通知"
      />
      <MonitorsManager
        initialMonitors={monitorList}
        renderedAt={Date.now()}
        endpoints={endpointList.map((e) => ({ id: e.id, name: e.name }))}
      />
    </div>
  )
}
