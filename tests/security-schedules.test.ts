import { beforeEach, describe, expect, it, vi } from "vitest"
import { scheduledPushes } from "@/lib/db/schema/schedules"
import {
  MAX_SCHEDULE_ATTEMPTS,
  runScheduledPushes,
  claimDueScheduledPushes,
  processClaimedJob,
} from "@/lib/schedules/run"
import type { PushDb } from "@/lib/push"

vi.mock("@/lib/push", () => ({
  pushToTarget: vi.fn(async () => ({ ok: true, status: 200, message: "推送成功" })),
}))

const { pushToTarget } = await import("@/lib/push") as any

const T0 = new Date("2026-12-12T12:00:00.000Z")

interface JobRow {
  id: string
  userId: string
  targetType: "endpoint"
  targetId: string
  title: string
  content: string
  fireAt: string
  repeat: "none" | "daily"
  status: string
  sentAt: string | null
  attempts: number
  createdAt: string
  updatedAt: string | null
}

function job(overrides: Partial<JobRow> = {}): JobRow {
  return {
    id: "j1",
    userId: "u1",
    targetType: "endpoint",
    targetId: "ep1",
    title: "提醒",
    content: "喝水",
    fireAt: new Date(T0.getTime() - 60_000).toISOString(),
    repeat: "none",
    status: "pending",
    sentAt: null,
    attempts: 0,
    createdAt: T0.toISOString(),
    updatedAt: null,
    ...overrides,
  }
}

function collectParams(node: any, out: unknown[] = []): unknown[] {
  if (node == null) return out
  if (typeof node === "string" || typeof node === "number" || typeof node === "boolean") {
    out.push(node)
    return out
  }
  if (typeof node !== "object") return out
  if (node.constructor?.name === "Param") {
    out.push(node.value)
    return out
  }
  if (Array.isArray(node.value)) return out
  const chunks = node.queryChunks
  if (Array.isArray(chunks)) {
    for (const chunk of chunks) collectParams(chunk, out)
  }
  return out
}

function collectSqlText(node: any): string {
  if (node == null) return ""
  if (typeof node === "string") return node
  if (typeof node !== "object") return "?"
  if (node.constructor?.name === "Param") return "?"
  if (Array.isArray(node.value)) return node.value.join("")
  const chunks = node.queryChunks
  if (Array.isArray(chunks)) return chunks.map(collectSqlText).join("")
  return ""
}

function scheduleDb(rows: JobRow[]) {
  const db = {
    query: {
      appSettings: { findFirst: async () => undefined },
    },
    all: async (query: any) => {
      const sqlText = collectSqlText(query)
      if (!sqlText.includes("UPDATE scheduled_pushes")) return []
      const params = collectParams(query)
      const strings = params.filter((p) => typeof p === "string") as string[]
      const limit = Number(params.find((p) => typeof p === "number") ?? 50)
      const nowIso = strings[0]
      const leaseCutoff = strings[2]
      const claimed = rows
        .filter(
          (row) =>
            row.fireAt <= nowIso &&
            (row.status === "pending" ||
              (row.status === "sending" && (row.updatedAt ?? "") <= leaseCutoff)),
        )
        .sort((a, b) =>
          a.fireAt < b.fireAt ? -1 : a.fireAt > b.fireAt ? 1 : a.id.localeCompare(b.id),
        )
        .slice(0, limit)
      for (const row of claimed) {
        row.status = "sending"
        row.attempts += 1
        row.updatedAt = nowIso
      }
      return claimed.map((row) => ({ ...row }))
    },
    update: (table: any) => ({
      set: (values: any) => ({
        where: (condition: any) => {
          const params = collectParams(condition)
          const id = params.find(
            (p) => typeof p === "string" && rows.some((r) => r.id === p),
          ) as string
          const row = rows.find((r) => r.id === id)
          const ownsLease =
            row != null &&
            row.status === "sending" &&
            params.includes("sending") &&
            params.includes(row.updatedAt ?? "")
          const apply = () => {
            if (ownsLease && row) Object.assign(row, values)
            return row
          }
          return {
            returning: async () => (ownsLease && row ? [apply()] : []),
            then: async (resolve: any) => resolve(apply()),
            catch: async () => undefined,
          }
        },
      }),
    }),
  } as unknown as PushDb
  return { db, rows }
}

beforeEach(() => {
  pushToTarget.mockClear()
  pushToTarget.mockImplementation(async () => ({ ok: true, status: 200, message: "推送成功" }))
})

describe("F15 定时推送原子认领", () => {
  it("到期 pending 任务被认领并推送一次后置 sent", async () => {
    const { db, rows } = scheduleDb([job()])
    await runScheduledPushes(db, T0)
    expect(pushToTarget).toHaveBeenCalledTimes(1)
    expect(rows[0].status).toBe("sent")
    expect(rows[0].sentAt).toBe(T0.toISOString())
    expect(rows[0].attempts).toBe(1)
  })

  it("同一时刻的第二轮运行不会重复发送", async () => {
    const { db, rows } = scheduleDb([job()])
    await runScheduledPushes(db, T0)
    await runScheduledPushes(db, T0)
    expect(pushToTarget).toHaveBeenCalledTimes(1)
    expect(rows[0].status).toBe("sent")
  })

  it("sending 中的任务在租约内不被重复认领", async () => {
    const { db, rows } = scheduleDb([job({ status: "sending", attempts: 1, updatedAt: T0.toISOString() })])
    const claimed = await claimDueScheduledPushes(db, new Date(T0.getTime() + 60_000))
    expect(claimed).toHaveLength(0)
    expect(pushToTarget).not.toHaveBeenCalled()
    expect(rows[0].attempts).toBe(1)
  })

  it("暂停中的任务到期也不被认领，恢复后回到 pending 才发送", async () => {
    const { db, rows } = scheduleDb([job({ status: "paused" })])
    await runScheduledPushes(db, T0)
    expect(pushToTarget).not.toHaveBeenCalled()
    expect(rows[0].status).toBe("paused")
    rows[0].status = "pending"
    await runScheduledPushes(db, T0)
    expect(pushToTarget).toHaveBeenCalledTimes(1)
    expect(rows[0].status).toBe("sent")
  })

  it("推送失败返回对象时退避重试，不再标 sent", async () => {
    pushToTarget.mockImplementation(async () => ({ ok: false, status: 500, message: "下游失败" }))
    const { db, rows } = scheduleDb([job()])
    await runScheduledPushes(db, T0)
    expect(rows[0].status).toBe("pending")
    expect(rows[0].attempts).toBe(1)
    expect(new Date(rows[0].fireAt).getTime()).toBeGreaterThan(T0.getTime())
  })

  it("达到尝试上限后标 failed 停损", async () => {
    pushToTarget.mockImplementation(async () => ({ ok: false, status: 500, message: "下游失败" }))
    const { db, rows } = scheduleDb([job({ attempts: MAX_SCHEDULE_ATTEMPTS - 1 })])
    await runScheduledPushes(db, T0)
    expect(rows[0].status).toBe("failed")
    expect(pushToTarget).toHaveBeenCalledTimes(1)
  })

  it("抛异常时同样退避重试", async () => {
    pushToTarget.mockImplementation(async () => {
      throw new Error("boom")
    })
    const { db, rows } = scheduleDb([job()])
    await runScheduledPushes(db, T0)
    expect(rows[0].status).toBe("pending")
    expect(rows[0].attempts).toBe(1)
    expect(new Date(rows[0].fireAt).getTime()).toBeGreaterThan(T0.getTime())
  })

  it("每日重复任务成功后回到 pending 并推进 fireAt、清零 attempts", async () => {
    const { db, rows } = scheduleDb([job({ repeat: "daily" })])
    await runScheduledPushes(db, T0)
    expect(rows[0].status).toBe("pending")
    expect(rows[0].attempts).toBe(0)
    expect(new Date(rows[0].fireAt).getTime()).toBeGreaterThan(T0.getTime())
  })

  it("多任务一次认领全部转为 sending", async () => {
    const { db, rows } = scheduleDb([job({ id: "j1" }), job({ id: "j2" })])
    const claimed = await claimDueScheduledPushes(db, T0)
    expect(claimed).toHaveLength(2)
    expect(rows.map((r) => r.status)).toEqual(["sending", "sending"])
    expect(rows.map((r) => r.attempts)).toEqual([1, 1])
  })
})

describe("R09 认领排序限量与租约令牌", () => {
  it("超过一批时只认领前 50 条，剩余不消耗尝试次数", async () => {
    const rows: JobRow[] = []
    for (let i = 0; i < 60; i++) {
      rows.push(job({ id: `j${String(i).padStart(2, "0")}` }))
    }
    const { db } = scheduleDb(rows)
    const claimed = await claimDueScheduledPushes(db, T0)
    expect(claimed).toHaveLength(50)
    expect(rows.slice(0, 50).every((r) => r.status === "sending" && r.attempts === 1)).toBe(true)
    expect(rows.slice(50).every((r) => r.status === "pending" && r.attempts === 0)).toBe(true)
  })

  it("认领按到期时间与 id 排序", async () => {
    const rows = [
      job({ id: "j-b", fireAt: new Date(T0.getTime() - 30_000).toISOString() }),
      job({ id: "j-a", fireAt: new Date(T0.getTime() - 30_000).toISOString() }),
      job({ id: "j-c", fireAt: new Date(T0.getTime() - 90_000).toISOString() }),
    ]
    const { db } = scheduleDb(rows)
    const claimed = await claimDueScheduledPushes(db, T0)
    expect(claimed.map((c) => c.id)).toEqual(["j-c", "j-a", "j-b"])
  })

  it("租约过期被重新认领后，旧执行者的回写不生效", async () => {
    const { db, rows } = scheduleDb([job()])
    const first = await claimDueScheduledPushes(db, T0)
    expect(first).toHaveLength(1)
    const later = new Date(T0.getTime() + 11 * 60_000)
    const second = await claimDueScheduledPushes(db, later)
    expect(second).toHaveLength(1)

    await processClaimedJob(db, first[0], "UTC", new Date(T0.getTime() + 12 * 60_000))
    expect(rows[0].sentAt).toBeNull()
    expect(rows[0].status).toBe("sending")
    expect(rows[0].updatedAt).toBe(later.toISOString())

    await processClaimedJob(db, second[0], "UTC", new Date(T0.getTime() + 12 * 60_000))
    expect(rows[0].status).toBe("sent")
    expect(rows[0].sentAt).toBe(new Date(T0.getTime() + 12 * 60_000).toISOString())
    expect(pushToTarget).toHaveBeenCalledTimes(2)
  })
})
