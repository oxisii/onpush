import { beforeEach, describe, expect, it, vi } from "vitest"
import type { PushDb } from "@/lib/push"

const state = vi.hoisted(() => ({
  db: null as any,
  claimWins: true,
  inserted: [] as any[],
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
  getDb: () => state.db,
}))

const { claimInstanceInit, claimGithubInit, releaseInstanceInit, githubInitAllowed } = await import(
  "@/lib/profile-service"
)
const { getOwnerUserId } = await import("@/lib/owner")
const { POST: registerPost } = await import("@/app/api/register/route")

function appSettingsDb(existing: Record<string, string> = {}) {
  const settings = { ...existing }
  const db = {
    query: {
      appSettings: {
        findFirst: async (opts?: any) => {
          const key = collectParams(opts?.where)[0] as string
          return settings[key] !== undefined ? { key, value: settings[key] } : undefined
        },
      },
    },
    insert: () => ({
      values: (v: any) => ({
        onConflictDoNothing: () => {
          if (settings[v.key] !== undefined) return { returning: async () => [] }
          settings[v.key] = v.value
          return { returning: async () => [{ key: v.key }] }
        },
      }),
    }),
    delete: () => ({
      where: async (w: unknown) => {
        const params = collectParams(w)
        const key = String(params[0])
        if (params.length >= 2 && settings[key] === params[1]) delete settings[key]
        return undefined
      },
    }),
  }
  return { db: db as unknown as PushDb, settings }
}

function registerDb(claimWins: boolean) {
  const inserted: any[] = []
  const db = {
    query: {
      users: {
        findFirst: async (opts?: any) => {
          if (!opts?.where) return null
          const params = collectParams(opts.where)
          return params.includes("taken") ? { id: "u-taken", username: "taken" } : null
        },
      },
    },
    insert: () => ({
      values: (v: any) => {
        inserted.push(v)
        const isUserRow = v.username !== undefined
        return {
          onConflictDoNothing: () =>
            claimWins && !isUserRow
              ? { returning: async () => [{ key: v.key }] }
              : { returning: async () => [] },
        }
      },
    }),
    delete: () => ({
      where: async () => undefined,
    }),
  }
  return { db: db as unknown as PushDb, inserted }
}

function registerRequest(username: string) {
  return new Request("http://localhost/api/register", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username, password: "password123" }),
  })
}

beforeEach(() => {
  state.db = null
  state.claimWins = true
  state.inserted = []
})

describe("R05 密码注册原子占位", () => {
  it("空库注册先占位再建用户，占位与用户共用同一 id", async () => {
    const { db, inserted } = registerDb(true)
    state.db = db
    const res = await registerPost(registerRequest("owner"))
    expect(res.status).toBe(201)
    const claim = inserted.find((v) => v.key === "owner_user_id")
    const user = inserted.find((v) => v.username === "owner")
    expect(claim).toBeDefined()
    expect(user).toBeDefined()
    expect(claim.value).toBe(user.id)
    expect(inserted.indexOf(claim)).toBeLessThan(inserted.indexOf(user))
  })

  it("占位被并发抢先时返回 403 且不建用户", async () => {
    const { db, inserted } = registerDb(false)
    state.db = db
    const res = await registerPost(registerRequest("owner"))
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ message: "注册已关闭" })
    expect(inserted.find((v) => v.username !== undefined)).toBeUndefined()
  })

  it("用户名已存在返回 400 且不占位", async () => {
    const { db, inserted } = registerDb(true)
    state.db = db
    const res = await registerPost(registerRequest("taken"))
    expect(res.status).toBe(400)
    expect(inserted).toHaveLength(0)
  })
})

describe("R05 占位与门禁辅助函数", () => {
  it("claimInstanceInit 首个成功、第二个失败", async () => {
    const { db, settings } = appSettingsDb()
    expect(await claimInstanceInit(db, "u-a")).toBe(true)
    expect(await claimInstanceInit(db, "u-b")).toBe(false)
    expect(settings["owner_user_id"]).toBe("u-a")
    await releaseInstanceInit(db, "u-b")
    expect(settings["owner_user_id"]).toBe("u-a")
    await releaseInstanceInit(db, "u-a")
    expect(settings["owner_user_id"]).toBeUndefined()
  })

  it("claimGithubInit 同一身份重试放行，其他身份拒绝", async () => {
    const { db } = appSettingsDb()
    expect(await claimGithubInit(db, "gh-1")).toBe(true)
    expect(await claimGithubInit(db, "gh-2")).toBe(false)
    expect(await claimGithubInit(db, "gh-1")).toBe(true)
  })

  it("githubInitAllowed 尊重 DISABLE_REGISTER 与预指定账号", () => {
    expect(githubInitAllowed("gh-1", {})).toBe(true)
    expect(githubInitAllowed("gh-1", { DISABLE_REGISTER: "true" })).toBe(false)
    expect(githubInitAllowed("gh-1", { GITHUB_INIT_ALLOWED_ID: "gh-1" })).toBe(true)
    expect(githubInitAllowed("gh-2", { GITHUB_INIT_ALLOWED_ID: "gh-1" })).toBe(false)
  })
})

describe("R05 owner 写入冲突读取最终持久化值", () => {
  it("占位已被他人写入时返回持久化值而非本次候选", async () => {
    const { db } = appSettingsDb({ owner_user_id: "u-persisted" })
    expect(await getOwnerUserId(db)).toBe("u-persisted")
  })

  it("无占位时按 id 排序选择并回读持久化结果", async () => {
    const users = [{ id: "u-b" }, { id: "u-a" }]
    const { db, settings } = appSettingsDb()
    ;(db as any).query.users = {
      findFirst: async () => [...users].sort((a, b) => a.id.localeCompare(b.id))[0],
    }
    const owner = await getOwnerUserId(db)
    expect(owner).toBe("u-a")
    expect(settings["owner_user_id"]).toBe("u-a")
  })
})
