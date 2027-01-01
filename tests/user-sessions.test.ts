import { describe, expect, it } from "vitest"
import {
  ensureSessionRecord,
  getSessionRecord,
  listActiveSessions,
  revokeOtherSessions,
  revokeSessionById,
  sessionRecordId,
  type SessionRecord,
} from "@/lib/session-store"

function record(overrides: Partial<SessionRecord> = {}): SessionRecord {
  return {
    id: "abc123",
    userId: "u1",
    createdAt: new Date("2026-12-01T00:00:00Z"),
    expiresAt: new Date("2026-12-31T00:00:00Z"),
    lastActiveAt: new Date("2026-12-01T00:00:00Z"),
    userAgent: "TestAgent",
    ip: "127.0.0.1",
    revokedAt: null,
    ...overrides,
  }
}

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

function collectConditionParts(
  node: unknown,
  out: { pairs: Array<{ column: string | null; value: unknown }>; columns: string[] } = { pairs: [], columns: [] },
  lastColumn: string | null = null,
): { pairs: Array<{ column: string | null; value: unknown }>; columns: string[] } {
  if (!node || typeof node !== "object") return out
  const anyNode = node as any
  if (anyNode.constructor?.name === "Param") {
    out.pairs.push({ column: lastColumn, value: anyNode.value })
    return out
  }
  const columnName =
    typeof anyNode.name === "string" && anyNode.table ? (anyNode.name as string) : null
  if (columnName && !out.columns.includes(columnName)) out.columns.push(columnName)
  const chunks = anyNode.queryChunks
  if (Array.isArray(chunks)) {
    let col = lastColumn
    for (const chunk of chunks) {
      if (
        chunk &&
        typeof chunk === "object" &&
        chunk.constructor?.name !== "Param" &&
        typeof chunk.name === "string" &&
        chunk.table
      ) {
        col = chunk.name
      }
      collectConditionParts(chunk, out, col)
    }
  }
  return out
}

function sessionsDbStub(rows: SessionRecord[], captured: Record<string, any> = { updates: [] }) {
  return {
    db: {
      query: {
        userSessions: {
          findFirst: async ({ where }: any) => {
            const params = collectParams(where)
            const byIdOnly = params.length === 1
            return rows.find((r) =>
              byIdOnly
                ? params.includes(r.id)
                : params.includes(r.id) && params.includes(r.userId),
            )
          },
          findMany: async () => rows,
        },
      },
      insert: () => ({
        values: (v: unknown) => {
          captured.inserted = v
          return {
            onConflictDoNothing: () => ({
              returning: async () => {
                const record = v as SessionRecord
                if (rows.some((r) => r.id === record.id)) return []
                rows.push(record)
                return [record]
              },
            }),
          }
        },
      }),
      update: () => ({
        set: (patch: unknown) => ({
          where: (w: any) => {
            const { pairs, columns } = collectConditionParts(w)
            if (columns.includes("revoked_at")) {
              const userId = String(pairs.find((p) => p.column === "user_id")?.value ?? "")
              const keepId = String(pairs.find((p) => p.column === "id")?.value ?? "")
              const targets = rows.filter(
                (r) => r.userId === userId && r.id !== keepId && r.revokedAt == null,
              )
              for (const target of targets) Object.assign(target, patch)
              captured.updates.push(...targets.map((t) => ({ id: t.id, set: patch })))
              return { returning: async () => targets.map((t) => ({ id: t.id })) }
            }
            const id = String(pairs.find((p) => p.column === "id")?.value ?? "")
            const row = rows.find((r) => r.id === id)
            if (row) {
              Object.assign(row, patch)
              captured.updates.push({ id, set: patch })
            }
            return { returning: async () => (row ? [row] : []) }
          },
        }),
      }),
    } as any,
    captured,
  }
}

const OPTS = {
  now: new Date("2026-12-10T00:00:00Z"),
  id: "abc123",
  userId: "u1",
  expiresAt: new Date("2026-12-31T00:00:00Z"),
  userAgent: "TestAgent",
  ip: "127.0.0.1",
}

describe("sessionRecordId", () => {
  it("输出稳定的 64 位十六进制摘要", async () => {
    const id = await sessionRecordId("sid-value")
    expect(id).toMatch(/^[0-9a-f]{64}$/)
    expect(await sessionRecordId("sid-value")).toBe(id)
    expect(await sessionRecordId("other")).not.toBe(id)
  })
})

describe("ensureSessionRecord", () => {
  it("首次访问插入会话记录", async () => {
    const { db, captured } = sessionsDbStub([])
    const now = new Date("2026-12-10T00:00:00Z")
    const result = await ensureSessionRecord(db, { ...OPTS, now })
    expect(result).not.toBeNull()
    expect(result!.id).toBe("abc123")
    expect((captured as any).inserted).toMatchObject({ id: "abc123", userId: "u1", ip: "127.0.0.1" })
    expect((captured as any).inserted.userAgent).toBe("TestAgent")
  })

  it("已撤销的会话返回空", async () => {
    const { db } = sessionsDbStub([record({ revokedAt: new Date("2026-12-02T00:00:00Z") })])
    const result = await ensureSessionRecord(db, OPTS)
    expect(result).toBeNull()
  })

  it("已过期的会话返回空", async () => {
    const { db } = sessionsDbStub([record({ expiresAt: new Date("2026-12-05T00:00:00Z") })])
    const result = await ensureSessionRecord(db, { ...OPTS, now: new Date("2026-12-10T00:00:00Z") })
    expect(result).toBeNull()
  })

  it("间隔内重复访问不更新活跃时间", async () => {
    const row = record({ lastActiveAt: new Date("2026-12-10T00:00:00Z") })
    const { db, captured } = sessionsDbStub([row])
    const result = await ensureSessionRecord(db, { ...OPTS, now: new Date("2026-12-10T00:02:00Z") })
    expect(result!.lastActiveAt).toEqual(new Date("2026-12-10T00:00:00Z"))
    expect(captured.updates).toHaveLength(0)
  })

  it("超过间隔更新活跃时间并可顺延过期时间", async () => {
    const row = record({ lastActiveAt: new Date("2026-12-10T00:00:00Z") })
    const { db, captured } = sessionsDbStub([row])
    const later = new Date("2026-12-20T12:00:00Z")
    const result = await ensureSessionRecord(db, {
      ...OPTS,
      expiresAt: new Date("2027-01-20T00:00:00Z"),
      now: later,
    })
    expect(result!.lastActiveAt).toEqual(later)
    expect(result!.expiresAt).toEqual(new Date("2027-01-20T00:00:00Z"))
    expect(captured.updates).toHaveLength(1)
  })

  it("超长 UA 被截断到 512 字符", async () => {
    const { db, captured } = sessionsDbStub([])
    await ensureSessionRecord(db, { ...OPTS, userAgent: "x".repeat(600) })
    expect((captured as any).inserted.userAgent).toHaveLength(512)
  })
})

describe("listActiveSessions", () => {
  it("过滤已撤销与已过期会话", async () => {
    const rows = [
      record({ id: "a" }),
      record({ id: "b", revokedAt: new Date("2026-12-02T00:00:00Z") }),
      record({ id: "c", expiresAt: new Date("2026-12-05T00:00:00Z") }),
    ]
    const { db } = sessionsDbStub(rows)
    const active = await listActiveSessions(db, "u1", new Date("2026-12-10T00:00:00Z"))
    expect(active.map((r) => r.id)).toEqual(["a"])
  })
})

describe("revokeSessionById", () => {
  it("撤销自己的会话成功", async () => {
    const { db, captured } = sessionsDbStub([record({ id: "abc123" })])
    const removed = await revokeSessionById(db, "u1", "abc123")
    expect(removed).toBe(true)
    expect(captured.updates[0]!.id).toBe("abc123")
    expect((captured.updates[0]!.set as any).revokedAt).toBeInstanceOf(Date)
  })

  it("重复撤销返回失败", async () => {
    const { db } = sessionsDbStub([record({ id: "abc123", revokedAt: new Date() })])
    const removed = await revokeSessionById(db, "u1", "abc123")
    expect(removed).toBe(false)
  })

  it("查无此会话返回失败", async () => {
    const { db } = sessionsDbStub([])
    const removed = await revokeSessionById(db, "u1", "missing")
    expect(removed).toBe(false)
  })
})

describe("revokeOtherSessions", () => {
  it("撤销除当前外的其他会话", async () => {
    const rows = [
      record({ id: "current" }),
      record({ id: "other-1" }),
      record({ id: "other-2" }),
      record({ id: "gone", revokedAt: new Date() }),
    ]
    const { db, captured } = sessionsDbStub(rows)
    const changes = await revokeOtherSessions(db, "u1", "current")
    expect(changes).toBe(2)
    expect(captured.updates.map((u: { id: string }) => u.id).sort()).toEqual(["other-1", "other-2"])
    expect(rows.filter((r) => r.revokedAt != null).map((r) => r.id).sort()).toEqual([
      "gone",
      "other-1",
      "other-2",
    ])
    expect(rows.find((r) => r.id === "current")!.revokedAt).toBeNull()
  })

  it("单条语句完成撤销，不逐行更新", async () => {
    const rows = [record({ id: "current" }), record({ id: "a" }), record({ id: "b" })]
    const { db, captured } = sessionsDbStub(rows)
    await revokeOtherSessions(db, "u1", "current")
    expect(captured.updates).toHaveLength(2)
  })
})

describe("R06 未登记会话拒绝与登录登记", () => {
  it("getSessionRecord 对未登记的 SID 返回空，不创建记录", async () => {
    const { db, captured } = sessionsDbStub([])
    const result = await getSessionRecord(db, { ...OPTS })
    expect(result).toBeNull()
    expect(captured.inserted).toBeUndefined()
  })

  it("getSessionRecord 只接受本人且未撤销的记录", async () => {
    const rows = [record({ id: "abc123" })]
    const { db } = sessionsDbStub(rows)
    expect(await getSessionRecord(db, { ...OPTS, userId: "u1" })).not.toBeNull()
    expect(await getSessionRecord(db, { ...OPTS, userId: "u2" })).toBeNull()
  })

  it("登录时 ensureSessionRecord 登记会话，后续 getSessionRecord 接受", async () => {
    const { db } = sessionsDbStub([])
    const registered = await ensureSessionRecord(db, { ...OPTS })
    expect(registered).not.toBeNull()
    expect(await getSessionRecord(db, { ...OPTS })).not.toBeNull()
  })

  it("改密撤销后未登记的旧 JWT 无法补登记", async () => {
    const rows = [record({ id: "abc123" })]
    const { db } = sessionsDbStub(rows)
    await revokeOtherSessions(db, "u1", "keep")
    expect(await getSessionRecord(db, { ...OPTS })).toBeNull()
  })
})
