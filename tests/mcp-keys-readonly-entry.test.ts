import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  ACCESS_TIERS,
  ACCESS_TIER_LABELS,
  ACCESS_TIER_OPTION_LABELS,
  ACCESS_TIER_SCOPE_HINT,
  ACCESS_TIER_SHORT_LABELS,
  verifyAccessToken,
} from "@/lib/access/tiers"
import type { PushDb } from "@/lib/push"

type KeyRow = {
  id: string
  name: string
  keyValue: string | null
  keyHash: string | null
  tier: "readonly" | "push" | "full"
  enabled: boolean
  createdAt: string
}

function extractParams(node: any, out: unknown[] = []): unknown[] {
  if (node == null) return out
  if (Array.isArray(node)) {
    for (const item of node) extractParams(item, out)
    return out
  }
  if (typeof node !== "object") return out
  if (node.constructor?.name === "Param") {
    out.push(node.value)
    return out
  }
  if (Array.isArray(node.queryChunks)) {
    for (const chunk of node.queryChunks) extractParams(chunk, out)
  }
  return out
}

const state = vi.hoisted(() => ({
  rows: [] as KeyRow[],
}))

function createMockDb(): PushDb {
  return {
    query: {
      mcpKeys: {
        findMany: async () => [...state.rows],
        findFirst: async ({ where }: any) => {
          const params = extractParams(where)
          return state.rows.find(
            (r) => params.includes(r.id) || params.includes(r.keyHash) || params.includes(r.keyValue),
          )
        },
      },
    },
    insert: () => ({
      values: async (row: KeyRow) => {
        state.rows.push({ ...row })
      },
    }),
    update: () => ({
      set: (patch: Partial<KeyRow>) => ({
        where: async (where: any) => {
          const params = extractParams(where)
          const target = state.rows.find((r) => params.includes(r.id))
          if (target) Object.assign(target, patch)
        },
      }),
    }),
    delete: () => ({
      where: async (where: any) => {
        const params = extractParams(where)
        state.rows = state.rows.filter((r) => !params.includes(r.id))
      },
    }),
  } as unknown as PushDb
}

vi.mock("@/lib/db", () => ({
  getDb: () => createMockDb(),
}))

vi.mock("@/lib/api-auth", async () => {
  const { NextResponse } = await import("next/server")
  return {
    requireOwner: async () => "u1",
    zodErrorResponse: (error: any) =>
      NextResponse.json({ error: error.errors[0]?.message ?? "参数错误" }, { status: 400 }),
  }
})

import { GET as listKeys, POST as createKey } from "@/app/api/mcp-keys/route"
import { DELETE as deleteKey, PATCH as patchKey } from "@/app/api/mcp-keys/[id]/route"
import { GET as revealKey } from "@/app/api/mcp-keys/[id]/reveal/route"

describe("MCP 只读密钥入口文案与完整生命周期", () => {
  beforeEach(() => {
    state.rows = []
  })

  it("三档权限展示文案完整、准确区分 readonly 与 push 且末句无句号", () => {
    for (const tier of ACCESS_TIERS) {
      expect(ACCESS_TIER_LABELS[tier]).toBeTruthy()
      expect(ACCESS_TIER_SHORT_LABELS[tier]).toBeTruthy()
      expect(ACCESS_TIER_OPTION_LABELS[tier]).toBeTruthy()
      expect(ACCESS_TIER_OPTION_LABELS[tier].endsWith("。")).toBe(false)
    }
    expect(ACCESS_TIER_OPTION_LABELS.readonly).toContain("只读")
    expect(ACCESS_TIER_OPTION_LABELS.readonly).toContain("不可推送")
    expect(ACCESS_TIER_OPTION_LABELS.push).not.toContain("只读查询")
    expect(ACCESS_TIER_SCOPE_HINT).toContain("12 个工具")
    expect(ACCESS_TIER_SCOPE_HINT).toContain("不可推送")
    expect(ACCESS_TIER_SCOPE_HINT.endsWith("。")).toBe(false)
  })

  it("支持创建 readonly 档密钥（含备注名）、复制原文、停用吊销与永久删除", async () => {
    const createRes = await createKey(
      new Request("http://localhost/api/mcp-keys", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "oCloud 只读接入", tier: "readonly" }),
      }),
    )
    expect(createRes.status).toBe(201)
    expect(createRes.headers.get("cache-control")).toBe("no-store")
    const created = (await createRes.json()) as {
      id: string
      name: string
      tier: string
      enabled: boolean
      hasKeyValue: boolean
      rawKey: string
    }
    expect(created.name).toBe("oCloud 只读接入")
    expect(created.tier).toBe("readonly")
    expect(created.enabled).toBe(true)
    expect(created.hasKeyValue).toBe(true)
    expect(created.rawKey.startsWith("opm_")).toBe(true)

    const db = createMockDb()
    const valid = await verifyAccessToken(db, created.rawKey, "read:status")
    expect(valid?.tier).toBe("readonly")
    expect(await verifyAccessToken(db, created.rawKey, "push:send")).toBeNull()
    expect(await verifyAccessToken(db, created.rawKey, "admin:write")).toBeNull()

    const revealRes = await revealKey(
      new Request(`http://localhost/api/mcp-keys/${created.id}/reveal`),
      { params: Promise.resolve({ id: created.id }) },
    )
    expect(revealRes.status).toBe(200)
    expect(revealRes.headers.get("cache-control")).toBe("no-store")
    expect(await revealRes.json()).toEqual({ key: created.rawKey })

    const disableRes = await patchKey(
      new Request(`http://localhost/api/mcp-keys/${created.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ enabled: false }),
      }),
      { params: Promise.resolve({ id: created.id }) },
    )
    expect(disableRes.status).toBe(200)
    expect(((await disableRes.json()) as { enabled: boolean }).enabled).toBe(false)
    expect(await verifyAccessToken(db, created.rawKey, "read:status")).toBeNull()

    const deleteRes = await deleteKey(
      new Request(`http://localhost/api/mcp-keys/${created.id}`, { method: "DELETE" }),
      { params: Promise.resolve({ id: created.id }) },
    )
    expect(deleteRes.status).toBe(200)
    const listRes = await listKeys()
    expect(await listRes.json()).toEqual([])
  })
})
