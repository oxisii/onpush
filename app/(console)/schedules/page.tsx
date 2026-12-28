import { getValidSession } from "@/lib/auth-guard"
import { redirect } from "next/navigation"
import { getDb } from "@/lib/db"
import { scheduledPushes } from "@/lib/db/schema/schedules"
import { endpoints } from "@/lib/db/schema/endpoints"
import { eq } from "drizzle-orm"
import { PageHeader } from "@/components/shell/page-header"
import { SchedulesManager } from "./schedules-manager"

export const dynamic = "force-dynamic"

export default async function SchedulesPage() {
  const session = await getValidSession()
  if (!session?.user?.id) redirect("/login")
  const userId = session.user.id
  const db = getDb()
  const [list, endpointList] = await Promise.all([
    db.query.scheduledPushes.findMany({
      where: eq(scheduledPushes.userId, userId),
      orderBy: (s, { desc }) => [desc(s.createdAt)],
    }),
    db.query.endpoints.findMany({ where: eq(endpoints.userId, userId) }),
  ])

  return (
    <div>
      <PageHeader
        title="定时推送"
        description="一次性与每日定时推送"
      />
      <SchedulesManager
        initial={list}
        endpoints={endpointList.map((e) => ({ id: e.id, name: e.name }))}
      />
    </div>
  )
}
