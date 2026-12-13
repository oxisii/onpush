import { beforeEach, describe, expect, it, vi } from "vitest"
import type { PushDb } from "@/lib/push"

vi.mock("@/lib/monitors/checks", () => ({
  runCheck: vi.fn(async () => ({ ok: true, latencyMs: 1, statusCode: 200, detail: null })),
}))

vi.mock("@/lib/monitors/notify", () => ({
  iso: (d: Date) => d.toISOString(),
  notify: vi.fn(async () => undefined),
}))

vi.mock("@/lib/monitors/heartbeats", () => ({
  runHeartbeatSweep: vi.fn(async () => undefined),
}))

vi.mock("@/lib/schedules/run", () => ({
  runScheduledPushes: vi.fn(async () => undefined),
}))

const { runMonitorSweep, runPendingRechecks } = await import("@/lib/monitors/run")
const { runCheck } = await import("@/lib/monitors/checks") as any

function monitorsDb(count: number) {
  const rows = Array.from({ length: count }, (_, i) => ({
    id: `m${i}`,
    userId: "u1",
    type: "tcp",
    name: `监控 ${i}`,
    config: JSON.stringify({ host: "example.com", port: 443 }),
    intervalMinutes: 5,
    isActive: true,
    status: "pending",
    pendingRecheckAt: null,
    lastCheckAt: null,
    expiryCheckedAt: null,
    certWarnedAt: null,
    domainWarnedAt: null,
    createdAt: "2026-12-01T00:00:00.000Z",
  }))
  const inserts: any[] = []
  const db = {
    query: {
      monitors: { findMany: async () => rows },
      incidents: { findFirst: async () => undefined },
    },
    insert: () => ({
      values: (v: any) => ({
        then: async (resolve: any) => {
          inserts.push(v)
          resolve(undefined)
        },
      }),
    }),
    update: () => ({
      set: () => ({
        where: () => ({
          then: async (resolve: any) => resolve(undefined),
        }),
      }),
    }),
  } as unknown as PushDb
  return { db, inserts, rows }
}

beforeEach(() => {
  runCheck.mockClear()
})

describe("R09 监控扫表单轮限量", () => {
  it("超过上限时一轮只检查前 50 个监控", async () => {
    const { db, inserts } = monitorsDb(80)
    await runMonitorSweep(db, new Date("2026-12-12T12:00:00.000Z"))
    expect(runCheck).toHaveBeenCalledTimes(50)
    expect(inserts).toHaveLength(50)
  })

  it("复查同样单轮限量", async () => {
    const { db, inserts } = monitorsDb(80)
    await runPendingRechecks(db, new Date("2026-12-12T12:00:00.000Z"))
    expect(runCheck).toHaveBeenCalledTimes(50)
    expect(inserts).toHaveLength(50)
  })
})
