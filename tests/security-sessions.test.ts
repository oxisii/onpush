import { beforeEach, describe, expect, it, vi } from "vitest"
import { readdirSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"

const stubs = vi.hoisted(() => ({
  session: null as any,
  record: null as any,
}))

vi.mock("@/lib/auth", () => ({
  auth: async () => stubs.session,
}))

vi.mock("@/lib/session-store", () => ({
  ensureSessionRecord: async () => stubs.record,
  getSessionRecord: async () => stubs.record,
  sessionRecordId: async (sid: string) => `sha-${sid}`,
}))

vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
}))

vi.mock("@/lib/db", () => ({
  getDb: () => ({
    query: {
      userSessions: { findFirst: async () => stubs.record },
      channels: { findMany: async () => [] },
      users: { findFirst: async () => null },
    },
  }),
}))

import { getValidSession } from "@/lib/auth-guard"

beforeEach(() => {
  stubs.session = null
  stubs.record = null
})

const validSession = {
  user: { id: "u1" },
  sid: "sid-1",
  expires: "2026-12-31T00:00:00.000Z",
}

describe("撤销感知会话守卫", () => {
  it("未登录返回 null", async () => {
    stubs.session = null
    expect(await getValidSession()).toBe(null)
  })

  it("无 sid 的旧令牌被拒绝", async () => {
    stubs.session = { user: { id: "u1" }, expires: "2026-12-31T00:00:00.000Z" }
    expect(await getValidSession()).toBe(null)
  })

  it("已撤销或已过期的会话记录被拒绝", async () => {
    stubs.session = validSession
    stubs.record = null
    expect(await getValidSession()).toBe(null)
  })

  it("现役会话正常通过", async () => {
    stubs.session = validSession
    stubs.record = { id: "sha-sid-1", userId: "u1", revokedAt: null }
    const session = await getValidSession()
    expect(session?.user?.id).toBe("u1")
  })
})

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) {
      if (entry === "node_modules" || entry === ".next") continue
      walk(full, out)
    } else if (/\.(ts|tsx)$/.test(entry)) {
      out.push(full)
    }
  }
  return out
}

describe("原始 auth() 入口收敛", () => {
  it("app 目录不再直接调用 auth()，守卫与 middleware 之外无旁路", () => {
    const root = process.cwd()
    const offenders: string[] = []
    for (const file of walk(join(root, "app"))) {
      const text = readFileSync(file, "utf8")
      if (/await auth\(\)/.test(text)) offenders.push(file)
    }
    expect(offenders).toEqual([])

    for (const file of walk(join(root, "lib"))) {
      if (!file.endsWith("auth-guard.ts") && !file.endsWith("auth.ts")) {
        const text = readFileSync(file, "utf8")
        if (/await auth\(\)/.test(text)) offenders.push(file)
      }
    }
    expect(offenders).toEqual([])
  })

  it("MCP 密钥管理路由全部走 requireOwner", () => {
    const root = process.cwd()
    const guarded = [
      "app/api/mcp-keys/route.ts",
      "app/api/mcp-keys/[id]/route.ts",
      "app/api/mcp-keys/[id]/reveal/route.ts",
      "app/api/mcp-keys/[id]/regenerate/route.ts",
    ]
    for (const rel of guarded) {
      const text = readFileSync(join(root, rel), "utf8")
      expect(text.includes("requireOwner"), rel).toBe(true)
    }
    for (const rel of ["app/api/settings/route.ts", "app/api/settings/ai-model-test/route.ts"]) {
      const text = readFileSync(join(root, rel), "utf8")
      expect(text.includes("requireOwner"), rel).toBe(true)
    }
  })
})

describe("渠道与端点路由走撤销感知守卫", () => {
  it("被撤销会话访问渠道列表返回 401", async () => {
    stubs.session = validSession
    stubs.record = null
    const { GET } = await import("@/app/api/channels/route")
    const res = await GET()
    expect(res.status).toBe(401)
  })

  it("被撤销会话创建渠道返回 401", async () => {
    stubs.session = validSession
    stubs.record = null
    const { POST } = await import("@/app/api/channels/route")
    const res = await POST(
      new Request("http://localhost/api/channels", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "n", type: "webhook", webhook: "https://example.com" }),
      }),
    )
    expect(res.status).toBe(401)
  })

  it("被撤销会话修改渠道返回 401", async () => {
    stubs.session = validSession
    stubs.record = null
    const { PATCH } = await import("@/app/api/channels/[channelId]/route")
    const res = await PATCH(
      new Request("http://localhost/api/channels/c1", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "n" }),
      }),
      { params: Promise.resolve({ channelId: "c1" }) },
    )
    expect(res.status).toBe(401)
  })

  it("被撤销会话列出与创建端点返回 401", async () => {
    stubs.session = validSession
    stubs.record = null
    const endpointsRoute = await import("@/app/api/endpoints/route")
    const res1 = await endpointsRoute.GET()
    expect(res1.status).toBe(401)
    const res2 = await endpointsRoute.POST(
      new Request("http://localhost/api/endpoints", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "e", channelIds: [] }),
      }),
    )
    expect(res2.status).toBe(401)
  })

  it("被撤销会话切换端点状态返回 401", async () => {
    stubs.session = validSession
    stubs.record = null
    const { POST } = await import("@/app/api/endpoints/[endpointId]/toggle/route")
    const res = await POST(new Request("http://localhost/x"), {
      params: Promise.resolve({ endpointId: "e1" }),
    })
    expect(res.status).toBe(401)
  })

  it("被撤销会话发起微信扫码登录返回 401", async () => {
    stubs.session = validSession
    stubs.record = null
    const { POST } = await import("@/app/api/weixin/login/start/route")
    const res = await POST()
    expect(res.status).toBe(401)
    const body = await res.json()
    expect(body).toEqual({ ok: false, error: "unauthorized" })
  })

  it("被撤销会话轮询微信登录返回 401", async () => {
    stubs.session = validSession
    stubs.record = null
    const { POST } = await import("@/app/api/weixin/login/poll/route")
    const res = await POST(
      new Request("http://localhost/api/weixin/login/poll", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ticket: "t" }),
      }),
    )
    expect(res.status).toBe(401)
  })
})
