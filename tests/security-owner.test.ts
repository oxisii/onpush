import { beforeEach, describe, expect, it, vi } from "vitest"
import { getOwnerUserId, isOwnerUser } from "@/lib/owner"
import type { PushDb } from "@/lib/push"

const state = vi.hoisted(() => ({
  nonOwner: false,
  existingUser: null as { id: string; username: string } | null,
  inserted: null as any,
  deletes: [] as Array<{ table: unknown; where: unknown }>,
  settings: {} as Record<string, string>,
  authedUser: null as { id: string; password: string; username: string } | null,
}))

function collectParams(node: unknown, out: unknown[] = []): unknown[] {
  if (!node || typeof node !== "object") return out
  if ((node as any).constructor?.name === "Param") {
    out.push((node as any).value)
    return out
  }
  const chunks = (node as any).queryChunks
  if (Array.isArray(chunks)) {
    for (const chunk of chunks) collectParams(chunk, out)
  }
  return out
}

vi.mock("@/lib/db", () => ({
  getDb: () => ({
    query: {
      users: {
        findFirst: async (opts?: any) => {
          if (!opts?.where) return state.existingUser
          const params = collectParams(opts.where)
          return state.existingUser && params.includes(state.existingUser.username)
            ? state.existingUser
            : null
        },
      },
      appSettings: {
        findFirst: async (opts?: any) => {
          const key = collectParams(opts?.where)[0]
          return state.settings[key as string] !== undefined
            ? { key, value: state.settings[key as string] }
            : undefined
        },
      },
      mcpKeys: {
        findMany: async () => [
          { id: "k1", name: "主密钥", tier: "full", enabled: true, createdAt: "2026-12-12", keyValue: "opm_x" },
        ],
        findFirst: async () => ({ id: "k1", keyValue: "opm_secret", enabled: true, tier: "full" }),
      },
    },
    insert: () => ({
      values: (v: any) => {
        state.inserted = v
        return {
          onConflictDoNothing: () => ({
            returning: async () => [v],
          }),
        }
      },
    }),
    delete: (table: unknown) => ({
      where: async (w: unknown) => {
        state.deletes.push({ table, where: w })
      },
    }),
  }),
}))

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

vi.mock("@/lib/auth-guard", () => ({
  getValidSession: async () =>
    state.authedUser ? { user: { id: state.authedUser.id } } : null,
  getValidUser: async () => {
    if (!state.authedUser) return null
    return { session: { user: { id: state.authedUser.id } }, user: state.authedUser }
  },
}))

import { POST as registerPost } from "@/app/api/register/route"
import { GET as mcpKeysGet, POST as mcpKeysPost } from "@/app/api/mcp-keys/route"
import { GET as revealGet } from "@/app/api/mcp-keys/[id]/reveal/route"
import { POST as settingsPost } from "@/app/api/settings/route"
import { POST as unbindPost } from "@/app/api/profile/github/unbind/route"
import { finishGithubBind } from "@/lib/github-bind-flow"

beforeEach(() => {
  state.nonOwner = false
  state.existingUser = null
  state.inserted = null
  state.deletes = []
  state.settings = {}
  state.authedUser = null
})

describe("所有者解析", () => {
  it("首个用户固化为所有者并持久化", async () => {
    const rows: Array<Record<string, unknown>> = []
    const db = {
      query: {
        appSettings: { findFirst: async ({ where }: any) => undefined },
        users: { findFirst: async () => ({ id: "u-first" }) },
      },
      insert: () => ({
        values: (v: any) => ({
          onConflictDoNothing: async () => {
            rows.push(v)
          },
        }),
      }),
    } as any
    expect(await getOwnerUserId(db)).toBe("u-first")
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ key: "owner_user_id", value: "u-first" })
  })

  it("已持久化的所有者直接读取", async () => {
    const db = {
      query: {
        appSettings: { findFirst: async () => ({ key: "owner_user_id", value: "u-saved" }) },
        users: { findFirst: async () => ({ id: "u-other" }) },
      },
    } as any
    expect(await getOwnerUserId(db)).toBe("u-saved")
    expect(await isOwnerUser(db, "u-other")).toBe(false)
  })

  it("无用户时无所有者", async () => {
    const db = {
      query: {
        appSettings: { findFirst: async () => undefined },
        users: { findFirst: async () => undefined },
      },
    } as any
    expect(await getOwnerUserId(db)).toBe(null)
  })
})

describe("注册收紧", () => {
  it("无用户时首个账号可注册且存 PBKDF2 哈希", async () => {
    const res = await registerPost(
      new Request("http://localhost/api/register", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ username: "owner", password: "password123" }),
      }),
    )
    expect(res.status).toBe(201)
    expect(String(state.inserted.password).startsWith("pbkdf2$100000$")).toBe(true)
  })

  it("已有用户时注册关闭", async () => {
    state.existingUser = { id: "u1", username: "owner" }
    const res = await registerPost(
      new Request("http://localhost/api/register", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ username: "second", password: "password123" }),
      }),
    )
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ message: "注册已关闭" })
    expect(state.inserted).toBe(null)
  })
})

describe("MCP 密钥所有者权限", () => {
  it("非所有者读取密钥列表被拒", async () => {
    state.nonOwner = true
    const res = await mcpKeysGet()
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ error: "仅实例所有者可操作" })
  })

  it("所有者可读取密钥列表", async () => {
    const res = await mcpKeysGet()
    expect(res.status).toBe(200)
    const list = (await res.json()) as any[]
    expect(list[0]).toMatchObject({ id: "k1", hasKeyValue: true })
  })

  it("非所有者创建密钥被拒", async () => {
    state.nonOwner = true
    const res = await mcpKeysPost(
      new Request("http://localhost/api/mcp-keys", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "新密钥", tier: "push" }),
      }),
    )
    expect(res.status).toBe(403)
  })

  it("非所有者查看密钥原文被拒", async () => {
    state.nonOwner = true
    const res = await revealGet(new Request("http://localhost/x"), {
      params: Promise.resolve({ id: "k1" }),
    })
    expect(res.status).toBe(403)
  })

  it("所有者可查看密钥原文", async () => {
    const res = await revealGet(new Request("http://localhost/x"), {
      params: Promise.resolve({ id: "k1" }),
    })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ key: "opm_secret" })
  })
})

describe("全局设置与 GitHub 绑定所有者权限", () => {
  it("非所有者保存设置被拒", async () => {
    state.nonOwner = true
    const res = await settingsPost(
      new Request("http://localhost/api/settings", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ timezone: "Asia/Shanghai" }),
      }) as any,
    )
    expect(res.status).toBe(403)
  })

  it("非所有者解绑 GitHub 被拒", async () => {
    state.settings["owner_user_id"] = "u1"
    state.authedUser = { id: "u2", password: "hashed", username: "second" }
    const res = await unbindPost()
    expect(res.status).toBe(403)
    expect(state.deletes).toHaveLength(0)
  })

  it("所有者解绑只删自己的绑定", async () => {
    state.settings["owner_user_id"] = "u1"
    state.authedUser = { id: "u1", password: "hashed", username: "owner" }
    const res = await unbindPost()
    expect(res.status).toBe(200)
    expect(state.deletes).toHaveLength(2)
    const accountDelete = state.deletes[0]
    expect(collectParams(accountDelete.where)).toEqual(["github", "u1"])
  })

  it("非所有者完成 GitHub 绑定被拒", async () => {
    state.settings["owner_user_id"] = "u1"
    state.authedUser = { id: "u2", password: "hashed", username: "second" }
    const request = new Request(
      "http://localhost/api/auth/callback/github?state=st&code=c",
      { headers: { cookie: "onpush_gh_bind_state=st" } },
    )
    const res = await finishGithubBind(request)
    expect(res.status).toBe(302)
    expect(res.headers.get("location")).toBe("/profile?github=error")
  })
})
