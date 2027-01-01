import { getValidSession } from "@/lib/auth-guard"
import { redirect } from "next/navigation"
import { getDb } from "@/lib/db"
import { isOwnerUser } from "@/lib/owner"
import { getRetentionDays } from "@/lib/push-history"
import { getTaskIntervals, getTickIntervalMinutes } from "@/lib/task-schedule"
import { getDailyReportConfig, type DailyReportConfig } from "@/lib/daily-report"
import { getWeeklyReportConfig, type WeeklyReportConfig } from "@/lib/weekly-report"
import { channels } from "@/lib/db/schema/channels"
import { eq } from "drizzle-orm"
import { getAiCommandPrompt, isAiCommandEnabled } from "@/lib/commands/store"
import { getAiCommandModel } from "@/lib/commands/model"
import { getTimezone } from "@/lib/timezone"
import { APP_VERSION } from "@/lib/version"
import { SettingsManager } from "./settings-manager"

export const dynamic = "force-dynamic"

export default async function SettingsPage() {
  const session = await getValidSession()
  if (!session?.user?.id) redirect("/login")
  const db = getDb()
  if (!(await isOwnerUser(db, session.user.id))) redirect("/endpoints")
  const retentionDays = await getRetentionDays(db)
  const tickIntervalMinutes = getTickIntervalMinutes()
  const taskIntervals = await getTaskIntervals(db, tickIntervalMinutes)
  const dailyReport: DailyReportConfig = await getDailyReportConfig(db)
  const weeklyReport: WeeklyReportConfig = await getWeeklyReportConfig(db)
  const channelList = session.user.id
    ? await db.query.channels.findMany({
        where: eq(channels.userId, session.user.id),
        columns: { id: true, name: true, type: true },
        orderBy: (channels, { desc }) => [desc(channels.createdAt)],
      })
    : []
  const aiCommandEnabled = await isAiCommandEnabled(db)
  const aiCommandModel = await getAiCommandModel(db)
  const aiCommandPrompt = await getAiCommandPrompt(db)
  const timezone = await getTimezone(db)

  return (
    <SettingsManager
      version={APP_VERSION}
      initialRetentionDays={retentionDays}
      initialTaskIntervals={taskIntervals}
      tickIntervalMinutes={tickIntervalMinutes}
      initialDailyReport={dailyReport}
      initialWeeklyReport={weeklyReport}
      channels={channelList}
      initialAiCommandEnabled={aiCommandEnabled}
      initialAiCommandModel={aiCommandModel}
      initialAiCommandPrompt={aiCommandPrompt}
      initialTimezone={timezone}
    />
  )
}
