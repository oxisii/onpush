import { describe, expect, it } from "vitest"
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js"
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import {
  AccessDeniedError,
  assertTierScope,
  tierCanPush,
  tierCanWrite,
  tierHasScope,
  tierIsReadonly,
  verifyAccessToken,
} from "@/lib/access/tiers"
import { commandAllowedForTier } from "@/lib/commands/binding"
import type { McpKeyTier } from "@/lib/db/schema/mcp-keys"
import type { McpContext } from "@/lib/mcp/context"
import { hashMcpKey } from "@/lib/mcp/keys"
import { createMcpServer } from "@/lib/mcp/server"
import { registerPushTools } from "@/lib/mcp/tools/push"
import { registerChannelWriteTools } from "@/lib/mcp/tools/channels"
import {
  computeNextFollowingCheckAt,
  deriveFollowingLastResult,
  deriveHeartbeatStatus,
  InvalidCursorError,
  queryFollowingDetail,
  queryFollowingItems,
  queryFollowings,
  queryHeartbeatStatus,
  queryHeartbeatsStatus,
  queryPushHistory,
  queryStatusSummary,
  truncatePushSummary,
} from "@/lib/queries"
import type { PushDb } from "@/lib/push"

const NOW = new Date("2027-01-02T12:00:00.000Z")

interface StubDataset {
  ownerId?: string
  followings?: any[]
  followingChannels?: any[]
  followingItems?: any[]
  pushHistory?: any[]
  channels?: any[]
  monitors?: any[]
  monitorChecks?: any[]
  incidents?: any[]
  heartbeats?: any[]
  mcpKeys?: any[]
  appSettings?: Record<string, string>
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
  const chunks = node.queryChunks
  if (Array.isArray(chunks)) {
    for (const chunk of chunks) extractParams(chunk, out)
  }
  return out
}

function buildDbStub(data: StubDataset = {}): PushDb {
  const ownerId = data.ownerId ?? "u1"
  const settings: Record<string, string> = {
    owner_user_id: ownerId,
    timezone: "Asia/Shanghai",
    ...(data.appSettings ?? {}),
  }
  const channelRows = data.channels ?? []
  const followingRows = data.followings ?? []
  const followingChannelRows = data.followingChannels ?? []
  const followingItemRows = data.followingItems ?? []
  const pushHistoryRows = data.pushHistory ?? []
  const monitorRows = data.monitors ?? []
  const monitorCheckRows = data.monitorChecks ?? []
  const incidentRows = data.incidents ?? []
  const heartbeatRows = data.heartbeats ?? []
  const mcpKeyRows = data.mcpKeys ?? []

  return {
    query: {
      appSettings: {
        findFirst: async ({ where }: any) => {
          const params = extractParams(where)
          const key = String(params[0] ?? "")
          return settings[key] !== undefined ? { key, value: settings[key] } : undefined
        },
      },
      users: {
        findFirst: async () => ({ id: ownerId }),
      },
      mcpKeys: {
        findFirst: async ({ where }: any) => {
          const params = extractParams(where)
          return mcpKeyRows.find(
            (k) => params.includes(k.keyHash) || params.includes(k.keyValue) || params.includes(k.id),
          )
        },
      },
      channels: {
        findMany: async ({ where }: any = {}) => {
          const params = extractParams(where)
          if (params.length === 0) return channelRows
          return channelRows.filter((c) => params.includes(c.userId) || params.includes(c.id))
        },
        findFirst: async ({ where }: any) => {
          const params = extractParams(where)
          return channelRows.find((c) => params.includes(c.id))
        },
      },
      followings: {
        findMany: async ({ where }: any = {}) => {
          const params = extractParams(where)
          if (params.length === 0) return followingRows
          return followingRows.filter((f) => params.includes(f.userId))
        },
        findFirst: async ({ where }: any) => {
          const params = extractParams(where)
          return followingRows.find(
            (f) => params.includes(f.id) && (params.length < 2 || params.includes(f.userId)),
          )
        },
      },
      followingChannels: {
        findMany: async ({ where }: any = {}) => {
          const params = extractParams(where)
          const flat = params.flatMap((p) => (Array.isArray(p) ? p : [p]))
          return followingChannelRows
            .filter((r) => flat.length === 0 || flat.includes(r.followingId))
            .map((r) => ({
              ...r,
              channel: channelRows.find((c) => c.id === r.channelId) ?? null,
            }))
        },
      },
      followingItems: {
        findMany: async ({ where, limit }: any = {}) => {
          const params = extractParams(where)
          const flat = params.flatMap((p) => (Array.isArray(p) ? p : [p]))
          const matched = followingItemRows.filter((item) =>
            flat.length === 0 ? true : flat.includes(item.followingId),
          )
          const sorted = [...matched].sort((a, b) => {
            const sa = a.publishedAt ?? a.seenAt
            const sb = b.publishedAt ?? b.seenAt
            if (sb !== sa) return sb.localeCompare(sa)
            if (b.seenAt !== a.seenAt) return b.seenAt.localeCompare(a.seenAt)
            return b.id.localeCompare(a.id)
          })
          return typeof limit === "number" && flat.length === 1 ? sorted.slice(0, limit) : sorted
        },
      },
      pushHistory: {
        findMany: async () => pushHistoryRows,
      },
      monitors: {
        findMany: async ({ where }: any = {}) => {
          const params = extractParams(where)
          if (params.length === 0) return monitorRows
          return monitorRows.filter((m) => {
            const userMatch = !params.some((p) => typeof p === "string") || params.includes(m.userId)
            const publicOnly = params.filter((p) => p === true).length >= 2
            if (publicOnly) return m.isActive && m.isPublic
            return userMatch
          })
        },
        findFirst: async ({ where }: any) => {
          const params = extractParams(where)
          return monitorRows.find(
            (m) => params.includes(m.id) && (params.length < 2 || params.includes(m.userId)),
          )
        },
      },
      monitorChecks: {
        findFirst: async ({ where }: any) => {
          const params = extractParams(where)
          return monitorCheckRows
            .filter((c) => params.includes(c.monitorId))
            .sort((a, b) => b.checkedAt.localeCompare(a.checkedAt))[0]
        },
        findMany: async ({ where, limit }: any) => {
          const params = extractParams(where)
          const matched = monitorCheckRows
            .filter((c) => params.includes(c.monitorId))
            .sort((a, b) => b.checkedAt.localeCompare(a.checkedAt))
          return typeof limit === "number" ? matched.slice(0, limit) : matched
        },
      },
      incidents: {
        findFirst: async ({ where }: any) => {
          const params = extractParams(where)
          return incidentRows.find(
            (inc) => params.includes(inc.monitorId) && inc.status === "open",
          )
        },
        findMany: async () => incidentRows,
      },
      heartbeats: {
        findMany: async ({ where }: any = {}) => {
          const params = extractParams(where)
          if (params.length === 0) return heartbeatRows
          return heartbeatRows.filter((h) => params.includes(h.userId))
        },
        findFirst: async ({ where }: any) => {
          const params = extractParams(where)
          return heartbeatRows.find(
            (h) => params.includes(h.id) && (params.length < 2 || params.includes(h.userId)),
          )
        },
      },
    },
    select: () => ({
      from: () => ({
        where: async (where: any) => {
          const params = extractParams(where)
          const monitorId = params[0]
          const since = typeof params[1] === "string" ? params[1] : ""
          const matched = monitorCheckRows.filter(
            (c) => c.monitorId === monitorId && (!since || c.checkedAt >= since),
          )
          return [{ total: matched.length, ok: matched.filter((c) => c.ok).length }]
        },
      }),
    }),
  } as unknown as PushDb
}

async function mcpRpc(db: PushDb, tier: McpKeyTier, body: Record<string, unknown>) {
  const server = await createMcpServer(db, tier, { keyId: "k-test", keyName: "聚合主页", owner: "聚合主页" })
  expect(server).not.toBeNull()
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  })
  await server!.connect(transport)
  try {
    const res = await transport.handleRequest(
      new Request("http://localhost/mcp", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
        },
        body: JSON.stringify(body),
      }),
    )
    return { status: res.status, json: (await res.json()) as any }
  } finally {
    await transport.close().catch(() => undefined)
  }
}

describe("可复用权限档位（MCP + 未来 Portal 令牌）", () => {
  it("readonly 档只含只读 scope，无推送与写权限", () => {
    expect(tierIsReadonly("readonly")).toBe(true)
    expect(tierCanPush("readonly")).toBe(false)
    expect(tierCanWrite("readonly")).toBe(false)
    expect(tierHasScope("readonly", "read:followings")).toBe(true)
    expect(tierHasScope("readonly", "read:push_history")).toBe(true)
    expect(tierHasScope("readonly", "read:status")).toBe(true)
    expect(tierHasScope("readonly", "read:monitors")).toBe(true)
    expect(tierHasScope("readonly", "read:heartbeats")).toBe(true)
    expect(tierHasScope("readonly", "read:channels")).toBe(true)
    expect(tierHasScope("readonly", "push:send")).toBe(false)
    expect(tierHasScope("readonly", "admin:write")).toBe(false)
    expect(() => assertTierScope("readonly", "push:send")).toThrow(AccessDeniedError)
    expect(() => assertTierScope("readonly", "admin:write")).toThrow(AccessDeniedError)
  })

  it("verifyAccessToken 按 scope 硬校验只读令牌", async () => {
    const rawKey = "opm_ReadOnlyTokenFixture123456789012345678"
    const keyHash = await hashMcpKey(rawKey)
    const db = buildDbStub({
      mcpKeys: [
        {
          id: "k-ro",
          name: "聚合主页",
          keyValue: rawKey,
          keyHash,
          tier: "readonly",
          enabled: true,
          createdAt: "2027-01-02T00:00:00.000Z",
        },
      ],
    })

    const allowed = await verifyAccessToken(db, rawKey, "read:status")
    expect(allowed?.tier).toBe("readonly")
    expect(allowed?.key.name).toBe("聚合主页")
    expect(await verifyAccessToken(db, rawKey, "push:send")).toBeNull()
    expect(await verifyAccessToken(db, rawKey, "admin:write")).toBeNull()
    expect(await verifyAccessToken(db, "opm_wrong", "read:status")).toBeNull()
  })

  it("渠道绑定指令在 readonly 档下禁止推送、测试与一切写操作", () => {
    for (const allowed of ["help", "status", "monitor", "track", "history", "channels"] as const) {
      expect(commandAllowedForTier(allowed, "readonly")).toBe(true)
    }
    for (const denied of [
      "push",
      "test",
      "confirm",
      "mute",
      "resume",
      "monitor_create",
      "following_delete",
      "heartbeat_update",
      "channel_disable",
    ] as const) {
      expect(commandAllowedForTier(denied, "readonly")).toBe(false)
    }
  })

  it("guardScope 运行时硬校验：即便绕过注册直接调写 handler 也返回拒绝", async () => {
    const handlers: Record<string, (args: any) => Promise<any>> = {}
    const server = {
      registerTool: (name: string, _cfg: unknown, handler: (args: any) => Promise<any>) => {
        handlers[name] = handler
      },
    } as unknown as McpServer
    const ctx = {
      db: buildDbStub(),
      ownerId: "u1",
      tier: "readonly" as McpKeyTier,
      source: { type: "mcp", userId: "u1" },
    } as McpContext
    registerPushTools(server, ctx)
    registerChannelWriteTools(server, ctx)

    const pushRes = await handlers.send_push({ channelIds: ["c1"], text: "hi" })
    expect(pushRes.isError).toBe(true)
    expect(pushRes.content[0].text).toContain("无权")

    const delRes = await handlers.delete_channel({ id: "c1" })
    expect(delRes.isError).toBe(true)
    expect(delRes.content[0].text).toContain("无权")
  })
})

describe("MCP 协议级权限隔离（JSON-RPC tools/list 与 tools/call）", () => {
  it("readonly 档 tools/list 仅暴露 12 个只读工具，调用任何推送/写工具被硬拒绝", async () => {
    const db = buildDbStub({
      channels: [
        {
          id: "c1",
          userId: "u1",
          name: "飞书",
          type: "feishu",
          status: "active",
          webhook: "https://open.feishu.cn/open-apis/bot/v2/hook/secret-token",
          secret: "super-secret",
          createdAt: "2027-01-01T00:00:00.000Z",
        },
      ],
    })

    const listRes = await mcpRpc(db, "readonly", { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} })
    expect(listRes.status).toBe(200)
    const toolNames = (listRes.json.result.tools as Array<{ name: string }>).map((t) => t.name)
    expect(toolNames).toHaveLength(12)
    expect(toolNames).not.toContain("send_push")
    expect(toolNames).not.toContain("create_following")
    expect(toolNames).not.toContain("delete_monitor")

    for (const blockedTool of [
      { name: "send_push", arguments: { channelIds: ["c1"], text: "blocked" } },
      { name: "create_following", arguments: { type: "rss", source: "https://example.com/rss", channelIds: ["c1"] } },
      { name: "delete_channel", arguments: { id: "c1" } },
      { name: "test_channel", arguments: { id: "c1" } },
      { name: "run_monitor", arguments: { id: "m1" } },
      { name: "delete_heartbeat", arguments: { id: "h1" } },
      { name: "list_endpoints", arguments: {} },
    ]) {
      const callRes = await mcpRpc(db, "readonly", {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: blockedTool,
      })
      const rejected = Boolean(callRes.json.error) || Boolean(callRes.json.result?.isError)
      expect(rejected, `expected ${blockedTool.name} to be rejected`).toBe(true)
    }

    const chRes = await mcpRpc(db, "readonly", {
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "list_channels", arguments: {} },
    })
    expect(chRes.json.result.isError).toBeUndefined()
    const rawText = chRes.json.result.content[0].text as string
    expect(rawText).not.toContain("super-secret")
    expect(rawText).not.toContain("secret-token")
  })
})

describe("追踪只读服务与分页查询", () => {
  it("返回追踪状态、最近检查、最近结果/失败原因、下次检查并脱敏 URL", async () => {
    const db = buildDbStub({
      channels: [{ id: "c1", userId: "u1", name: "TG", type: "telegram", status: "active" }],
      followings: [
        {
          id: "f1",
          userId: "u1",
          name: "正常源",
          type: "rss",
          sourceUrl: "https://feed.example.com/rss?key=secret1",
          sourceLabel: "https://feed.example.com/rss?key=secret1",
          rsshubTarget: null,
          rsshubIdentifier: null,
          targetId: "",
          notify: true,
          includePrerelease: false,
          status: "active",
          checkIntervalMinutes: 30,
          consecutiveFailures: 0,
          lastError: null,
          lastCheckedAt: "2027-01-02T11:45:00.000Z",
          lastPushedAt: "2027-01-02T11:00:00.000Z",
          latestItemTitle: "新文章",
          latestItemUrl: "https://feed.example.com/p/1?token=abc",
          createdAt: "2027-01-01T00:00:00.000Z",
          updatedAt: "2027-01-02T11:45:00.000Z",
        },
        {
          id: "f2",
          userId: "u1",
          name: "失败源",
          type: "github",
          sourceUrl: "https://github.com/org/repo/releases.atom",
          sourceLabel: "org/repo",
          rsshubTarget: null,
          rsshubIdentifier: null,
          targetId: "",
          notify: true,
          includePrerelease: false,
          status: "paused",
          checkIntervalMinutes: 15,
          consecutiveFailures: 5,
          lastError: "请求超时",
          lastCheckedAt: "2027-01-02T10:00:00.000Z",
          lastPushedAt: null,
          latestItemTitle: null,
          latestItemUrl: null,
          createdAt: "2027-01-01T00:00:00.000Z",
          updatedAt: "2027-01-02T10:00:00.000Z",
        },
        {
          id: "f3",
          userId: "u1",
          name: "未检查源",
          type: "rsshub",
          sourceUrl: "/telegram/channel/news",
          sourceLabel: "news",
          rsshubTarget: "telegram",
          rsshubIdentifier: "news",
          targetId: "",
          notify: false,
          includePrerelease: false,
          status: "active",
          checkIntervalMinutes: 15,
          consecutiveFailures: 0,
          lastError: null,
          lastCheckedAt: null,
          lastPushedAt: null,
          latestItemTitle: null,
          latestItemUrl: null,
          createdAt: "2027-01-01T00:00:00.000Z",
          updatedAt: "2027-01-01T00:00:00.000Z",
        },
      ],
      followingChannels: [{ followingId: "f1", channelId: "c1" }],
      followingItems: [
        {
          id: "fi1",
          followingId: "f1",
          itemId: "item-1",
          title: "新文章",
          url: "https://feed.example.com/p/1?token=abc",
          publishedAt: "2027-01-02T11:00:00.000Z",
          seenAt: "2027-01-02T11:01:00.000Z",
          pushedAt: "2027-01-02T11:01:05.000Z",
        },
      ],
    })

    const all = await queryFollowings(db, "u1", { now: NOW })
    expect(all).toHaveLength(3)

    const f1 = all.find((f) => f.id === "f1")!
    expect(f1.lastResult).toBe("ok")
    expect(f1.lastError).toBeNull()
    expect(f1.nextCheckAt).toBe("2027-01-02T12:15:00.000Z")
    expect(f1.sourceUrl).toBe("https://feed.example.com/rss")
    expect(f1.sourceLabel).toBe("https://feed.example.com/rss")
    expect(f1.latestItemUrl).toBe("https://feed.example.com/p/1")
    expect(f1.latestItem?.url).toBe("https://feed.example.com/p/1")

    const f2 = all.find((f) => f.id === "f2")!
    expect(f2.lastResult).toBe("error")
    expect(f2.lastError).toBe("请求超时")
    expect(f2.consecutiveFailures).toBe(5)
    expect(f2.nextCheckAt).toBeNull()

    const f3 = all.find((f) => f.id === "f3")!
    expect(f3.lastResult).toBe("never")
    expect(f3.nextCheckAt).toBe(NOW.toISOString())

    const pausedOnly = await queryFollowings(db, "u1", { status: "paused", now: NOW })
    expect(pausedOnly.map((f) => f.id)).toEqual(["f2"])

    const detail = await queryFollowingDetail(db, "u1", "f1", { now: NOW })
    expect(detail?.nextCheckAt).toBe("2027-01-02T12:15:00.000Z")
    expect(detail?.lastResult).toBe("ok")
    expect(await queryFollowingDetail(db, "u1", "missing")).toBeNull()
  })

  it("queryFollowingItems 支持 limit、游标分页、pushedOnly、脱敏与空结果", async () => {
    const db = buildDbStub({
      followings: [
        { id: "f1", userId: "u1", name: "源一", type: "rss" },
        { id: "f2", userId: "u2", name: "他人源", type: "rss" },
      ],
      followingItems: [
        {
          id: "i1",
          followingId: "f1",
          itemId: "k1",
          title: "条目1",
          url: "https://example.com/1?secret=1",
          publishedAt: "2027-01-02T10:00:00.000Z",
          seenAt: "2027-01-02T10:01:00.000Z",
          pushedAt: "2027-01-02T10:01:01.000Z",
        },
        {
          id: "i2",
          followingId: "f1",
          itemId: "k2",
          title: "条目2",
          url: "https://example.com/2?secret=2",
          publishedAt: "2027-01-02T11:00:00.000Z",
          seenAt: "2027-01-02T11:01:00.000Z",
          pushedAt: null,
        },
        {
          id: "i3",
          followingId: "f1",
          itemId: "k3",
          title: "条目3",
          url: "https://example.com/3",
          publishedAt: "2027-01-02T12:00:00.000Z",
          seenAt: "2027-01-02T12:01:00.000Z",
          pushedAt: "2027-01-02T12:01:01.000Z",
        },
        {
          id: "i4",
          followingId: "f2",
          itemId: "k4",
          title: "他人条目",
          url: "https://other.example.com/4",
          publishedAt: "2027-01-02T12:30:00.000Z",
          seenAt: "2027-01-02T12:30:00.000Z",
          pushedAt: "2027-01-02T12:30:00.000Z",
        },
      ],
    })

    const page1 = await queryFollowingItems(db, "u1", { limit: 2 })
    expect(page1?.items.map((x) => x.id)).toEqual(["i3", "i2"])
    expect(page1?.items[1].url).toBe("https://example.com/2")
    expect(page1?.hasMore).toBe(true)
    expect(page1?.nextCursor).toBeTruthy()

    const page2 = await queryFollowingItems(db, "u1", { limit: 2, cursor: page1!.nextCursor! })
    expect(page2?.items.map((x) => x.id)).toEqual(["i1"])
    expect(page2?.hasMore).toBe(false)
    expect(page2?.nextCursor).toBeNull()

    const pushed = await queryFollowingItems(db, "u1", { pushedOnly: true })
    expect(pushed?.items.map((x) => x.id)).toEqual(["i3", "i1"])

    expect(await queryFollowingItems(db, "u1", { followingId: "f2" })).toBeNull()
    await expect(queryFollowingItems(db, "u1", { cursor: "bad-cursor" })).rejects.toThrow(
      InvalidCursorError,
    )

    const empty = await queryFollowingItems(buildDbStub(), "u1")
    expect(empty).toEqual({ items: [], nextCursor: null, hasMore: false })
  })

  it("deriveFollowingLastResult 与 computeNextFollowingCheckAt 边界行为", () => {
    expect(
      deriveFollowingLastResult({
        status: "invalid",
        lastCheckedAt: "2027-01-02T10:00:00.000Z",
        lastError: null,
        consecutiveFailures: 0,
      }),
    ).toBe("error")
    expect(
      computeNextFollowingCheckAt(
        { status: "invalid", lastCheckedAt: "2027-01-02T10:00:00.000Z", checkIntervalMinutes: 15 },
        NOW,
      ),
    ).toBeNull()
  })
})

describe("通知历史只读服务与分页/截断", () => {
  const sampleHistory = [
    {
      id: "h4",
      userId: "u1",
      sourceType: "mcp",
      sourceLabel: "Agent（full）",
      sourceOwner: "Agent",
      title: "第四条",
      summary: "长正文".repeat(60),
      ok: true,
      channels: JSON.stringify([{ channelId: "c1", channelName: "飞书", ok: true, message: "ok" }]),
      ip: "1.2.3.4",
      userAgent: "agent/1",
      createdAt: "2027-01-02T12:00:00.000Z",
    },
    {
      id: "h3",
      userId: "u1",
      sourceType: "following",
      sourceLabel: "GitHub",
      sourceOwner: null,
      title: "第三条",
      summary: "同秒靠后 id",
      ok: false,
      channels: JSON.stringify([{ channelId: "c2", channelName: "TG", ok: false, message: "timeout" }]),
      ip: null,
      userAgent: null,
      createdAt: "2027-01-02T11:00:00.000Z",
    },
    {
      id: "h2",
      userId: "u1",
      sourceType: "following",
      sourceLabel: "RSS",
      sourceOwner: null,
      title: "第二条",
      summary: "同秒靠前 id",
      ok: true,
      channels: JSON.stringify([{ channelId: "c1", channelName: "飞书", ok: true, message: "ok" }]),
      ip: null,
      userAgent: null,
      createdAt: "2027-01-02T11:00:00.000Z",
    },
    {
      id: "h1",
      userId: "u1",
      sourceType: "monitor",
      sourceLabel: "官网",
      sourceOwner: null,
      title: "第一条",
      summary: "恢复通知",
      ok: true,
      channels: JSON.stringify([{ channelId: "c2", channelName: "TG", ok: true, message: "ok" }]),
      ip: null,
      userAgent: null,
      createdAt: "2027-01-02T10:00:00.000Z",
    },
    {
      id: "h-other",
      userId: "u2",
      sourceType: "mcp",
      sourceLabel: "他人",
      sourceOwner: "Other",
      title: "不应可见",
      summary: "隔离数据",
      ok: true,
      channels: "[]",
      ip: null,
      userAgent: null,
      createdAt: "2027-01-02T13:00:00.000Z",
    },
  ]

  it("支持 limit + cursor 稳定翻页（含同时间戳按 id 排序）、正文截断、渠道/状态筛选与脱敏", async () => {
    const db = buildDbStub({ pushHistory: sampleHistory })

    const p1 = await queryPushHistory(db, "u1", { limit: 2, summaryLength: 20, includeClientMeta: false })
    expect(p1.items.map((x) => x.id)).toEqual(["h4", "h3"])
    expect(p1.items[0].summary).toHaveLength(20)
    expect(p1.items[0].summary.endsWith("…")).toBe(true)
    expect(p1.items[0].status).toBe("success")
    expect(p1.items[0].sourceOwner).toBe("Agent")
    expect(p1.items[0].ip).toBeUndefined()
    expect(p1.items[0].userAgent).toBeUndefined()
    expect(p1.items[1].status).toBe("failed")
    expect(p1.hasMore).toBe(true)
    expect(p1.nextCursor).toBeTruthy()

    const p2 = await queryPushHistory(db, "u1", { limit: 2, cursor: p1.nextCursor! })
    expect(p2.items.map((x) => x.id)).toEqual(["h2", "h1"])
    expect(p2.hasMore).toBe(false)
    expect(p2.nextCursor).toBeNull()

    const byChannel = await queryPushHistory(db, "u1", { channel: "飞书", limit: 1 })
    expect(byChannel.items.map((x) => x.id)).toEqual(["h4"])
    expect(byChannel.hasMore).toBe(true)
    const byChannelNext = await queryPushHistory(db, "u1", {
      channel: "c1",
      limit: 1,
      cursor: byChannel.nextCursor!,
    })
    expect(byChannelNext.items.map((x) => x.id)).toEqual(["h2"])
    expect(byChannelNext.hasMore).toBe(false)

    const failedOnly = await queryPushHistory(db, "u1", { ok: false, includeClientMeta: true })
    expect(failedOnly.items.map((x) => x.id)).toEqual(["h3"])
    expect(failedOnly.items[0]).toHaveProperty("ip")

    expect(truncatePushSummary("   a   b   ", 10)).toBe("a b")
    await expect(queryPushHistory(db, "u1", { cursor: "not-valid" })).rejects.toThrow(
      InvalidCursorError,
    )
  })

  it("空结果返回空数组与空游标", async () => {
    const db = buildDbStub({ pushHistory: [] })
    expect(await queryPushHistory(db, "u1", { limit: 10 })).toEqual({
      items: [],
      nextCursor: null,
      hasMore: false,
    })
  })
})

describe("状态与心跳只读服务", () => {
  it("deriveHeartbeatStatus 准确区分正常/超时/待打卡/已暂停与超期秒数", () => {
    expect(
      deriveHeartbeatStatus(
        {
          isActive: false,
          nextDueAt: "2027-01-02T11:00:00.000Z",
          lastPingAt: null,
          missedNotifiedAt: "2027-01-02T11:00:00.000Z",
        },
        NOW,
      ),
    ).toEqual({ status: "paused", overdue: false, overdueSeconds: null })

    expect(
      deriveHeartbeatStatus(
        {
          isActive: true,
          nextDueAt: "2027-01-02T11:55:00.000Z",
          lastPingAt: "2027-01-02T11:50:00.000Z",
          missedNotifiedAt: null,
        },
        NOW,
      ),
    ).toEqual({ status: "missed", overdue: true, overdueSeconds: 300 })

    expect(
      deriveHeartbeatStatus(
        {
          isActive: true,
          nextDueAt: "2027-01-02T11:55:00.000Z",
          lastPingAt: "2027-01-02T11:56:00.000Z",
          missedNotifiedAt: null,
        },
        NOW,
      ),
    ).toEqual({ status: "ok", overdue: false, overdueSeconds: null })

    expect(
      deriveHeartbeatStatus(
        {
          isActive: true,
          nextDueAt: "2027-01-02T12:10:00.000Z",
          lastPingAt: null,
          missedNotifiedAt: null,
        },
        NOW,
      ),
    ).toEqual({ status: "pending", overdue: false, overdueSeconds: null })
  })

  it("queryStatusSummary 汇总服务/监控/渠道/心跳/追踪，且只读模式隐藏 targetId 与凭据", async () => {
    const db = buildDbStub({
      monitors: [
        {
          id: "m1",
          userId: "u1",
          name: "主页",
          type: "http",
          status: "up",
          isActive: true,
          isPublic: true,
          intervalMinutes: 5,
          targetType: "endpoint",
          targetId: "ep-secret-1",
          lastCheckAt: "2027-01-02T11:59:00.000Z",
          createdAt: "2027-01-01T00:00:00.000Z",
        },
      ],
      monitorChecks: [
        {
          id: "mc1",
          monitorId: "m1",
          checkedAt: "2027-01-02T11:59:00.000Z",
          kind: "check",
          ok: true,
          latencyMs: 42,
          statusCode: 200,
          detail: "OK",
        },
      ],
      channels: [
        {
          id: "c1",
          userId: "u1",
          name: "TG",
          type: "telegram",
          status: "active",
          botToken: "123:secret-bot-token",
          secret: "S".repeat(32),
          chatId: "999",
          silentEnabled: false,
          createdAt: "2027-01-01T00:00:00.000Z",
        },
      ],
      heartbeats: [
        {
          id: "hb1",
          userId: "u1",
          name: "每日备份",
          cron: "0 4 * * *",
          nextDueAt: "2027-01-02T11:50:00.000Z",
          lastPingAt: "2027-01-01T04:00:00.000Z",
          missedNotifiedAt: "2027-01-02T11:50:00.000Z",
          targetType: "endpoint",
          targetId: "ep-secret-2",
          isActive: true,
          createdAt: "2027-01-01T00:00:00.000Z",
          updatedAt: "2027-01-02T11:50:00.000Z",
        },
      ],
      followings: [
        {
          id: "f1",
          userId: "u1",
          status: "active",
          lastError: null,
          consecutiveFailures: 0,
        },
      ],
    })

    const roSummary = await queryStatusSummary(db, "u1", { includeTarget: false, now: NOW })
    expect(roSummary.overall).toBe("degraded")
    expect(roSummary.service.ok).toBe(true)
    expect(roSummary.monitors.summary).toMatchObject({ total: 1, active: 1, up: 1, down: 0 })
    expect(roSummary.channels.summary).toMatchObject({ total: 1, active: 1, inactive: 0 })
    expect(roSummary.heartbeats.summary).toMatchObject({ total: 1, active: 1, missed: 1 })
    expect(roSummary.followings).toMatchObject({ total: 1, active: 1, failing: 0 })

    const serialized = JSON.stringify(roSummary)
    expect(serialized).not.toContain("ep-secret-1")
    expect(serialized).not.toContain("ep-secret-2")
    expect(serialized).not.toContain("secret-bot-token")

    const fullSummary = await queryStatusSummary(db, "u1", { includeTarget: true, now: NOW })
    expect(fullSummary.monitors.items[0].targetId).toBe("ep-secret-1")
    expect(fullSummary.heartbeats.items[0].targetId).toBe("ep-secret-2")

    const hbList = await queryHeartbeatsStatus(db, "u1", { includeTarget: false, now: NOW })
    expect(hbList[0].status).toBe("missed")
    expect(hbList[0].overdueSeconds).toBe(600)
    expect(hbList[0].targetId).toBeUndefined()

    const hbSingle = await queryHeartbeatStatus(db, "u1", "hb1", { includeTarget: false, now: NOW })
    expect(hbSingle?.status).toBe("missed")
    expect(await queryHeartbeatStatus(db, "u1", "missing", { now: NOW })).toBeNull()
  })

  it("空数据下 queryStatusSummary 与 MCP 工具均返回干净空态", async () => {
    const db = buildDbStub()
    const summary = await queryStatusSummary(db, "u1", { now: NOW })
    expect(summary.overall).toBe("unknown")
    expect(summary.monitors.items).toEqual([])
    expect(summary.channels.items).toEqual([])
    expect(summary.heartbeats.items).toEqual([])
    expect(summary.followings).toEqual({ total: 0, active: 0, paused: 0, invalid: 0, failing: 0 })

    const rpcSummary = await mcpRpc(db, "readonly", {
      jsonrpc: "2.0",
      id: 10,
      method: "tools/call",
      params: { name: "get_status_summary", arguments: {} },
    })
    expect(rpcSummary.json.result.isError).toBeUndefined()
    expect(JSON.parse(rpcSummary.json.result.content[0].text).overall).toBe("unknown")

    const rpcHb = await mcpRpc(db, "readonly", {
      jsonrpc: "2.0",
      id: 11,
      method: "tools/call",
      params: { name: "get_heartbeat_status", arguments: {} },
    })
    expect(JSON.parse(rpcHb.json.result.content[0].text)).toEqual({
      summary: { total: 0, active: 0, paused: 0, ok: 0, missed: 0, pending: 0 },
      heartbeats: [],
    })

    const rpcHistory = await mcpRpc(db, "readonly", {
      jsonrpc: "2.0",
      id: 12,
      method: "tools/call",
      params: { name: "list_push_history", arguments: { limit: 10 } },
    })
    expect(JSON.parse(rpcHistory.json.result.content[0].text)).toEqual({
      items: [],
      nextCursor: null,
      hasMore: false,
    })

    const rpcItems = await mcpRpc(db, "readonly", {
      jsonrpc: "2.0",
      id: 13,
      method: "tools/call",
      params: { name: "list_following_items", arguments: { limit: 10 } },
    })
    expect(JSON.parse(rpcItems.json.result.content[0].text)).toEqual({
      items: [],
      nextCursor: null,
      hasMore: false,
    })
  })
})
