import { getValidSession } from "@/lib/auth-guard"
import { redirect } from "next/navigation"
import { getDb } from "@/lib/db"
import { integrations } from "@/lib/db/schema/integrations"
import { endpoints } from "@/lib/db/schema/endpoints"
import { eq } from "drizzle-orm"
import { PageHeader } from "@/components/shell/page-header"
import { IntegrationsManager } from "./integrations-manager"

export const dynamic = "force-dynamic"

export default async function IntegrationsPage() {
  const session = await getValidSession()
  if (!session?.user?.id) redirect("/login")
  const userId = session.user.id
  const db = getDb()
  const [list, endpointList] = await Promise.all([
    db.query.integrations.findMany({
      where: eq(integrations.userId, userId),
      orderBy: (i, { desc }) => [desc(i.createdAt)],
    }),
    db.query.endpoints.findMany({ where: eq(endpoints.userId, userId) }),
  ])

  return (
    <div>
      <PageHeader
        title="Webhook 集成"
        description="接收外部事件并触发推送"
      />
      <IntegrationsManager
        initial={list}
        endpoints={endpointList.map((e) => ({ id: e.id, name: e.name }))}
      />
    </div>
  )
}
