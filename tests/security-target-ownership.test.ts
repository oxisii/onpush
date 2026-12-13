import { beforeEach, describe, expect, it, vi } from "vitest"
import { NextResponse } from "next/server"

const state = vi.hoisted(() => ({
  nonOwner: false,
  endpoints: [] as Array<{ id: string; userId: string; status: string; channelId: string | null }>,
  inserted: [] as any[],
}))

vi.mock("@/lib/db", () => ({
  getDb: () => ({
    query: {
      endpoints: {
        findFirst: async ({ where }: any) => {
          const params = collectParams(where)
          const row = state.endpoints.find((e) => e.id === params[0])
          if (!row) return undefined
          if (params.length > 1 && params.includes(row.userId)) return row
          if (params.length === 1) return row
          return undefined
        },
      },
      integrations: {
        findFirst: async () => ({
          id: "it1",
          userId: "u1",
          provider: "github",
          isActive: true,
          targetType: "endpoint",
          targetId: "ep1",
          rule: null,
        }),
      },
      monitors: {
        findFirst: async () => ({
          id: "m1",
          userId: "u1",
          config: "{}",
        }),
      },
      heartbeats: {
        findFirst: async () => ({
          id: "hb1",
          userId: "u1",
        }),
      },
      appSettings: { findFirst: async () => undefined },
    },
    all: async () => [],
    insert: () => ({
      values: (v: any) => {
        state.inserted.push(v)
        return { onConflictDoNothing: async () => {} }
      },
    }),
    update: () => ({
      set: (v: any) => ({
        where: () => ({
          returning: async () => {
            state.inserted.push(v)
            return []
          },
          then: async (resolve: any) => {
            state.inserted.push(v)
            resolve(undefined)
          },
        }),
      }),
    }),
  }),
}))

function collectParams(node: any, out: unknown[] = []): unknown[] {
  if (node == null) return out
  if (typeof node !== "object") return out
  if (node.constructor?.name === "Param") {
    out.push(node.value)
    return out
  }
  const chunks = node.queryChunks
  if (Array.isArray(chunks)) {
    for (const chunk of chunks) collectParams(chunk, out)
  }
  return out
}

vi.mock("@/lib/api-auth", async () => {
  const { NextResponse } = await import("next/server")
  return {
    requireUser: async () => "u1",
    requireOwner: async () => {
      if (state.nonOwner) {
        return NextResponse.json({ error: "仅实例所有者可操作" }, { status: 403 })
      }
      return "u1"
    },
    zodErrorResponse: (error: any) =>
      NextResponse.json({ error: error.errors[0]?.message ?? "参数错误" }, { status: 400 }),
  }
})

import { POST as integrationsPost } from "@/app/api/integrations/route"
import { PATCH as integrationsPatch } from "@/app/api/integrations/[id]/route"
import { POST as monitorsPost } from "@/app/api/monitors/route"
import { PATCH as monitorsPatch } from "@/app/api/monitors/[id]/route"
import { POST as heartbeatsPost } from "@/app/api/monitors/heartbeats/route"
import { PATCH as heartbeatsPatch } from "@/app/api/monitors/heartbeats/[id]/route"
import { POST as schedulesPost } from "@/app/api/schedules/route"
import { POST as schedulesRunPost } from "@/app/api/schedules/run/route"
import { POST as monitorsRunPost } from "@/app/api/monitors/run/route"
import { pushToTarget } from "@/lib/push"
import { targetOwnedByUser } from "@/lib/target-ownership"
import type { PushDb } from "@/lib/push"

beforeEach(() => {
  state.nonOwner = false
  state.endpoints = [
    { id: "ep-mine", userId: "u1", status: "active", channelId: null },
    { id: "ep-other", userId: "u2", status: "active", channelId: null },
  ]
  state.inserted = []
})

function jsonRequest(url: string, body: any) {
  return new Request(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })
}

describe("F08 写入侧目标归属校验", () => {
  it("他人端点不能成为集成目标", async () => {
    const res = await integrationsPost(
      jsonRequest("http://localhost/api/integrations", {
        name: "集成",
        provider: "github",
        targetType: "endpoint",
        targetId: "ep-other",
      }) as any,
    )
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: "推送目标不存在" })
    expect(state.inserted).toHaveLength(0)
  })

  it("自己端点可以成为集成目标", async () => {
    const res = await integrationsPost(
      jsonRequest("http://localhost/api/integrations", {
        name: "集成",
        provider: "github",
        targetType: "endpoint",
        targetId: "ep-mine",
      }) as any,
    )
    expect(res.status).toBe(201)
  })

  it("集成 PATCH 换成他人端点被拒", async () => {
    const res = await integrationsPatch(
      jsonRequest("http://localhost/api/integrations/it1", { targetId: "ep-other" }) as any,
      { params: Promise.resolve({ id: "it1" }) },
    )
    expect(res.status).toBe(400)
    expect(state.inserted).toHaveLength(0)
  })

  it("监控创建与 PATCH 的目标归属校验", async () => {
    const bad = await monitorsPost(
      jsonRequest("http://localhost/api/monitors", {
        name: "监控",
        type: "http",
        config: {},
        targetId: "ep-other",
        targetType: "endpoint",
      }) as any,
    )
    expect(bad.status).toBe(400)
    const patch = await monitorsPatch(
      jsonRequest("http://localhost/api/monitors/m1", { targetId: "ep-other" }) as any,
      { params: Promise.resolve({ id: "m1" }) },
    )
    expect(patch.status).toBe(400)
  })

  it("心跳创建与 PATCH 的目标归属校验", async () => {
    const bad = await heartbeatsPost(
      jsonRequest("http://localhost/api/monitors/heartbeats", {
        name: "心跳",
        cron: "*/5 * * * *",
        targetId: "ep-other",
        targetType: "endpoint",
      }) as any,
    )
    expect(bad.status).toBe(400)
    const patch = await heartbeatsPatch(
      jsonRequest("http://localhost/api/monitors/heartbeats/hb1", { targetId: "ep-other" }) as any,
      { params: Promise.resolve({ id: "hb1" }) },
    )
    expect(patch.status).toBe(400)
  })

  it("定时推送创建的目标归属校验", async () => {
    const bad = await schedulesPost(
      jsonRequest("http://localhost/api/schedules", {
        targetType: "endpoint",
        targetId: "ep-other",
        title: "t",
        content: "c",
        fireAt: T0,
        repeat: "none",
      }) as any,
    )
    expect(bad.status).toBe(400)
    expect(state.inserted).toHaveLength(0)
  })

  it("targetOwnedByUser 空目标视为通过", async () => {
    const db = (await import("@/lib/db")).getDb() as unknown as PushDb
    expect(await targetOwnedByUser(db, "u1", null)).toBe(true)
    expect(await targetOwnedByUser(db, "u1", "ep-mine")).toBe(true)
    expect(await targetOwnedByUser(db, "u1", "ep-other")).toBe(false)
  })
})

const T0 = "2026-12-13T10:00:00.000Z"

describe("F08 后台执行侧目标归属校验", () => {
  it("pushToTarget 校验目标属于发起用户", async () => {
    const db = (await import("@/lib/db")).getDb() as unknown as PushDb
    const denied = await pushToTarget(
      db,
      "endpoint",
      "ep-other",
      { title: "x" },
      null,
      { type: "schedule", label: "x", userId: "u1" },
      "u1",
    )
    expect(denied.ok).toBe(false)
    expect(denied.status).toBe(403)
    expect(denied.message).toBe("推送目标不属于该用户")

    const allowed = await pushToTarget(
      db,
      "endpoint",
      "ep-mine",
      { title: "x" },
      null,
      { type: "schedule", label: "x", userId: "u1" },
      "u1",
    )
    expect(allowed.status).not.toBe(403)
  })
})

describe("F15 手动全实例执行限所有者", () => {
  it("非所有者触发定时推送全实例执行被拒", async () => {
    state.nonOwner = true
    const res = await schedulesRunPost()
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ error: "仅实例所有者可操作" })
  })

  it("非所有者触发监控巡检被拒", async () => {
    state.nonOwner = true
    const res = await monitorsRunPost(
      new Request("http://localhost/api/monitors/run?full=1") as any,
    )
    expect(res.status).toBe(403)
  })

  it("所有者可以触发", async () => {
    state.nonOwner = false
    const res = await schedulesRunPost()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
  })
})
