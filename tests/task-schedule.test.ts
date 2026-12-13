import { describe, expect, it } from "vitest"
import { claimTaskRun } from "@/lib/task-schedule"
import {
  cronExpressionFor,
  DEFAULT_CRON_INTERVAL_MINUTES,
  DEFAULT_TASK_INTERVAL_MINUTES,
  emptyTaskIntervals,
  formatIntervalMinutes,
  getTaskIntervals,
  getTaskLastRun,
  getTickIntervalMinutes,
  isTaskDue,
  isValidCronIntervalMinutes,
  markTaskRan,
  resolveCronIntervalMinutes,
  SCHEDULED_TASK_KEYS,
  setTaskInterval,
  taskIntervalOptions,
  taskIntervalSettingKey,
} from "@/lib/task-schedule"

function settingsDbStub(rows: Record<string, string>) {
  return {
    query: {
      appSettings: {
        findMany: async () =>
          Object.entries(rows)
            .filter(([k]) => k.startsWith("task_interval_min."))
            .map(([key, value]) => ({ key, value })),
        findFirst: async ({ where }: any) => {
          const param = (where?.queryChunks ?? []).find((c: any) => c?.constructor?.name === "Param")
          const key = param?.value ?? ""
          return rows[key] !== undefined ? { key, value: rows[key] } : undefined
        },
      },
    },
    insert: () => ({
      values: (v: any) => ({
        onConflictDoUpdate: async ({ set }: any) => {
          rows[v.key] = set.value
        },
      }),
    }),
  } as any
}

describe("cron 间隔解析", () => {
  it("合法值（整除 60）原样返回", () => {
    for (const m of [1, 2, 3, 4, 5, 6, 10, 12, 15, 20, 30, 60]) {
      expect(resolveCronIntervalMinutes(String(m))).toBe(m)
      expect(isValidCronIntervalMinutes(m)).toBe(true)
    }
  })

  it("未设置回落 5 分钟", () => {
    expect(resolveCronIntervalMinutes(undefined)).toBe(5)
    expect(resolveCronIntervalMinutes(null)).toBe(5)
    expect(resolveCronIntervalMinutes("")).toBe(5)
    expect(resolveCronIntervalMinutes("  ")).toBe(5)
    expect(DEFAULT_CRON_INTERVAL_MINUTES).toBe(5)
  })

  it("非法值回落 5 分钟", () => {
    for (const bad of ["7", "0", "-3", "61", "5.5", "abc", "90"]) {
      expect(resolveCronIntervalMinutes(bad)).toBe(5)
    }
  })

  it("触发器表达式：60 分钟用每小时整点，其余 */n", () => {
    expect(cronExpressionFor(60)).toBe("0 * * * *")
    expect(cronExpressionFor(5)).toBe("*/5 * * * *")
    expect(cronExpressionFor(1)).toBe("*/1 * * * *")
    expect(cronExpressionFor(15)).toBe("*/15 * * * *")
  })

  it("运行时从 env 读取 tick", () => {
    expect(getTickIntervalMinutes({ CRON_INTERVAL_MINUTES: "1" })).toBe(1)
    expect(getTickIntervalMinutes({ CRON_INTERVAL_MINUTES: "abc" })).toBe(5)
    expect(getTickIntervalMinutes({})).toBe(5)
  })
})

describe("任务到期判断", () => {
  const now = new Date("2026-12-11T12:00:00.000Z")

  it("无上次运行记录视为到期", () => {
    expect(isTaskDue(null, 5, now)).toBe(true)
    expect(isTaskDue("not-a-date", 5, now)).toBe(true)
  })

  it("未到间隔视为未到期，到达或超过间隔视为到期", () => {
    const last = "2026-12-11T11:56:00.000Z"
    expect(isTaskDue(last, 5, now)).toBe(false)
    expect(isTaskDue(last, 4, now)).toBe(true)
    expect(isTaskDue(last, 10, now)).toBe(false)
    expect(isTaskDue("2026-12-11T11:55:00.000Z", 5, now)).toBe(true)
  })
})

describe("任务间隔读写", () => {
  it("默认值全部 5 分钟且覆盖全部任务类型", () => {
    const intervals = emptyTaskIntervals()
    expect(SCHEDULED_TASK_KEYS).toEqual([
      "following",
      "monitor",
      "heartbeat",
      "scheduled_push",
      "history_cleanup",
      "digest_delivery",
      "weekly_report",
      "weixin_poll",
      "cmcc_poll",
      "qq_poll",
    ])
    for (const key of SCHEDULED_TASK_KEYS) {
      expect(intervals[key]).toBe(DEFAULT_TASK_INTERVAL_MINUTES)
    }
  })

  it("读取设置并按 tick 下限截断", async () => {
    const db = settingsDbStub({
      "task_interval_min.following": "30",
      "task_interval_min.monitor": "2",
      "task_interval_min.unknown_task": "10",
      "task_last_run.following": "2026-12-11T00:00:00.000Z",
    })
    const intervals = await getTaskIntervals(db, 5)
    expect(intervals.following).toBe(30)
    expect(intervals.monitor).toBe(5)
    expect(intervals.heartbeat).toBe(5)
    expect((intervals as any).unknown_task).toBeUndefined()
  })

  it("tick 为 1 分钟时下限放开到 1", async () => {
    const db = settingsDbStub({ "task_interval_min.heartbeat": "1" })
    const intervals = await getTaskIntervals(db, 1)
    expect(intervals.heartbeat).toBe(1)
  })

  it("写入间隔与上次运行时间（upsert）", async () => {
    const rows: Record<string, string> = {}
    const db = settingsDbStub(rows)
    await setTaskInterval(db, "monitor", 15)
    expect(rows[taskIntervalSettingKey("monitor")]).toBe("15")
    await markTaskRan(db, "monitor", new Date("2026-12-11T12:00:00.000Z"))
    expect(await getTaskLastRun(db, "monitor")).toBe("2026-12-11T12:00:00.000Z")
    expect(await getTaskLastRun(db, "heartbeat")).toBeNull()
  })
})

describe("设置界面档位", () => {
  it("tick 5 分钟时下限为 5 分钟档", () => {
    const options = taskIntervalOptions(5)
    expect(options[0]).toBe(5)
    expect(options).toContain(1440)
  })

  it("tick 1 分钟时包含 1 分钟档", () => {
    const options = taskIntervalOptions(1)
    expect(options[0]).toBe(1)
    expect(options).not.toContain(3)
  })

  it("分钟数格式化", () => {
    expect(formatIntervalMinutes(1)).toBe("1 分钟")
    expect(formatIntervalMinutes(30)).toBe("30 分钟")
    expect(formatIntervalMinutes(60)).toBe("1 小时")
    expect(formatIntervalMinutes(1440)).toBe("24 小时")
  })
})

describe("R09 任务认领原子化", () => {
  it("首次认领成功，间隔内重复认领失败，到期后可再次认领", async () => {
    function claimDb() {
      const rows: Record<string, string> = {}
      const db = {
        all: async (query: any) => {
          const paramNodes: string[] = []
          const walk = (node: any) => {
            if (node == null) return
            if (typeof node === "string" || typeof node === "number") {
              paramNodes.push(String(node))
              return
            }
            if (typeof node !== "object") return
            if (node.constructor?.name === "Param") {
              paramNodes.push(String(node.value))
              return
            }
            if (Array.isArray(node.value)) return
            if (Array.isArray(node.queryChunks)) node.queryChunks.forEach(walk)
          }
          walk(query)
          const [key, value, , dueBefore] = paramNodes
          if (rows[key] === undefined) {
            rows[key] = value
            return [{ key }]
          }
          if (rows[key] <= dueBefore) {
            rows[key] = value
            return [{ key }]
          }
          return []
        },
      }
      return { db, rows }
    }

    const { db } = claimDb()
    const first = new Date("2026-12-12T12:00:00.000Z")
    expect(await claimTaskRun(db as any, "monitor", 5, first)).toBe(true)
    expect(await claimTaskRun(db as any, "monitor", 5, new Date(first.getTime() + 60_000))).toBe(false)
    expect(await claimTaskRun(db as any, "monitor", 5, new Date(first.getTime() + 6 * 60_000))).toBe(true)
  })
})
