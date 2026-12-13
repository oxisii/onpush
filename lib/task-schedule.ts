import { eq, like, sql } from "drizzle-orm"
import { appSettings } from "@/lib/db/schema/push-history"
import type { PushDb } from "@/lib/push"

const CRON_INTERVAL_MINUTES_ENV = "CRON_INTERVAL_MINUTES"
export const DEFAULT_CRON_INTERVAL_MINUTES = 5
export const ALLOWED_CRON_INTERVALS = [1, 2, 3, 4, 5, 6, 10, 12, 15, 20, 30, 60]

export function isValidCronIntervalMinutes(value: number): boolean {
  return Number.isInteger(value) && value >= 1 && value <= 60 && 60 % value === 0
}

export function resolveCronIntervalMinutes(raw?: string | null): number {
  if (raw === undefined || raw === null || raw.trim() === "") return DEFAULT_CRON_INTERVAL_MINUTES
  const parsed = Number(raw.trim())
  return isValidCronIntervalMinutes(parsed) ? parsed : DEFAULT_CRON_INTERVAL_MINUTES
}

export function cronExpressionFor(minutes: number): string {
  if (minutes === 60) return "0 * * * *"
  return `*/${minutes} * * * *`
}

export function getTickIntervalMinutes(env?: { CRON_INTERVAL_MINUTES?: string }): number {
  const raw = env?.CRON_INTERVAL_MINUTES ?? process.env[CRON_INTERVAL_MINUTES_ENV]
  return resolveCronIntervalMinutes(raw)
}

export const SCHEDULED_TASKS = [
  { key: "following", label: "追踪检查" },
  { key: "monitor", label: "监控检查" },
  { key: "heartbeat", label: "心跳到期扫描" },
  { key: "scheduled_push", label: "定时推送巡检" },
  { key: "history_cleanup", label: "推送历史清理" },
  { key: "digest_delivery", label: "系统日报与暂存投递" },
  { key: "weekly_report", label: "每周报告投递" },
  { key: "weixin_poll", label: "微信轮询" },
  { key: "cmcc_poll", label: "CMCC 短连" },
  { key: "qq_poll", label: "QQ 短连" },
] as const

export type ScheduledTaskKey = (typeof SCHEDULED_TASKS)[number]["key"]

export const SCHEDULED_TASK_KEYS = SCHEDULED_TASKS.map((t) => t.key) as ScheduledTaskKey[]

export const DEFAULT_TASK_INTERVAL_MINUTES = 5
export const MAX_TASK_INTERVAL_MINUTES = 43200

const WEIXIN_POLL_INTERVAL_MINUTES = 5
const CMCC_POLL_INTERVAL_MINUTES = 5
const QQ_POLL_INTERVAL_MINUTES = 5

export function taskIntervalSettingKey(task: string): string {
  return `task_interval_min.${task}`
}

function taskLastRunSettingKey(task: string): string {
  return `task_last_run.${task}`
}

export function isTaskDue(lastRun: string | null, intervalMinutes: number, now: Date): boolean {
  if (!lastRun) return true
  const last = new Date(lastRun).getTime()
  if (!Number.isFinite(last)) return true
  return now.getTime() - last >= intervalMinutes * 60_000
}

export type TaskIntervals = Record<ScheduledTaskKey, number>

export async function getTaskIntervals(db: PushDb, tickMinutes: number): Promise<TaskIntervals> {
  const result = { ...emptyTaskIntervals() }
  try {
    const rows = await db.query.appSettings.findMany({
      where: like(appSettings.key, "task_interval_min.%"),
    })
    for (const row of rows) {
      const key = row.key.replace("task_interval_min.", "") as ScheduledTaskKey
      if (!SCHEDULED_TASK_KEYS.includes(key)) continue
      const parsed = Number.parseInt(row.value, 10)
      if (Number.isFinite(parsed) && parsed > 0) {
        result[key] = Math.max(tickMinutes, parsed)
      }
    }
  } catch (error) {
    console.warn("[task-schedule] read intervals failed", error)
  }
  return result
}

export function emptyTaskIntervals(): TaskIntervals {
  return {
    following: DEFAULT_TASK_INTERVAL_MINUTES,
    monitor: DEFAULT_TASK_INTERVAL_MINUTES,
    heartbeat: DEFAULT_TASK_INTERVAL_MINUTES,
    scheduled_push: DEFAULT_TASK_INTERVAL_MINUTES,
    history_cleanup: DEFAULT_TASK_INTERVAL_MINUTES,
    digest_delivery: DEFAULT_TASK_INTERVAL_MINUTES,
    weekly_report: DEFAULT_TASK_INTERVAL_MINUTES,
    weixin_poll: WEIXIN_POLL_INTERVAL_MINUTES,
    cmcc_poll: CMCC_POLL_INTERVAL_MINUTES,
    qq_poll: QQ_POLL_INTERVAL_MINUTES,
  }
}

export async function setTaskInterval(db: PushDb, task: ScheduledTaskKey, minutes: number): Promise<void> {
  const now = new Date().toISOString()
  await db
    .insert(appSettings)
    .values({ key: taskIntervalSettingKey(task), value: String(minutes), updatedAt: now })
    .onConflictDoUpdate({ target: appSettings.key, set: { value: String(minutes), updatedAt: now } })
}

export async function getTaskLastRun(db: PushDb, task: string): Promise<string | null> {
  const row = await db.query.appSettings.findFirst({
    where: eq(appSettings.key, taskLastRunSettingKey(task)),
  })
  return row?.value ?? null
}

export async function markTaskRan(db: PushDb, task: string, now: Date): Promise<void> {
  const iso = now.toISOString()
  await db
    .insert(appSettings)
    .values({ key: taskLastRunSettingKey(task), value: iso, updatedAt: iso })
    .onConflictDoUpdate({ target: appSettings.key, set: { value: iso, updatedAt: iso } })
}

/** 原子认领本轮任务：上次运行未到间隔则不认领，多个实例并发只有一个执行 */
export async function claimTaskRun(
  db: PushDb,
  task: string,
  intervalMinutes: number,
  now: Date,
): Promise<boolean> {
  const iso = now.toISOString()
  const dueBefore = new Date(now.getTime() - intervalMinutes * 60_000).toISOString()
  const rows = await db.all<{ key: string }>(sql`
    INSERT INTO app_settings (key, value, updated_at)
    VALUES (${taskLastRunSettingKey(task)}, ${iso}, ${iso})
    ON CONFLICT (key) DO UPDATE SET
      value = excluded.value,
      updated_at = excluded.updated_at
    WHERE app_settings.value <= ${dueBefore}
    RETURNING key
  `)
  return rows.length > 0
}

export function taskIntervalOptions(tickMinutes: number): number[] {
  const ladder = [5, 10, 15, 30, 60, 120, 240, 360, 720, 1440]
  const options = new Set<number>([tickMinutes, ...ladder.filter((m) => m > tickMinutes)])
  return [...options].sort((a, b) => a - b)
}

export function formatIntervalMinutes(minutes: number): string {
  if (minutes < 60) return `${minutes} 分钟`
  return `${minutes / 60} 小时`
}
