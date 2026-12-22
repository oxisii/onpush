import { describe, expect, it } from "vitest"
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import type { McpContext } from "@/lib/mcp/context"
import type { McpKeyTier } from "@/lib/db/schema/mcp-keys"
import { registerMonitorListTools } from "@/lib/mcp/tools/monitors"

function captureTools(tier: McpKeyTier, monitors: any[]) {
  const handlers: Record<string, () => Promise<any>> = {}
  const server = {
    registerTool: (name: string, _config: unknown, handler: () => Promise<any>) => {
      handlers[name] = handler
    },
  } as unknown as McpServer
  const ctx = {
    db: {
      query: {
        monitors: { findMany: async () => monitors },
        monitorChecks: { findFirst: async () => null },
        incidents: { findFirst: async () => null },
      },
      select: () => ({
        from: () => ({
          where: async () => [{ total: 1, ok: 1 }],
        }),
      }),
    } as never,
    ownerId: "u1",
    tier,
    source: { type: "mcp", userId: "u1" },
  } as McpContext
  registerMonitorListTools(server, ctx)
  return handlers
}

const monitorRow = {
  id: "m1",
  userId: "u1",
  name: "私有监控",
  type: "http",
  status: "up",
  isActive: true,
  intervalMinutes: 5,
  targetType: "endpoint",
  targetId: "ep-secret-push-capability",
  lastCheckAt: "2026-12-12T12:00:00.000Z",
  createdAt: "2026-12-01T00:00:00.000Z",
  config: "{}",
}

describe("R12 push 档监控读取最小字段", () => {
  it("push 档不返回 targetId、诊断与故障信息", async () => {
    const handlers = captureTools("push", [monitorRow])
    expect(handlers["get_monitor_status"]).toBeUndefined()
    const result = await handlers["list_monitors"]()
    const text = JSON.stringify(result)
    expect(text).not.toContain("ep-secret-push-capability")
    expect(text).not.toContain("targetId")
    expect(text).not.toContain("lastDetail")
    expect(text).not.toContain("openIncident")
    const first = (result as any).content[0].text
    const parsed = JSON.parse(first)
    expect(parsed[0]).toMatchObject({
      id: "m1",
      name: "私有监控",
      type: "http",
      status: "up",
      isActive: true,
    })
  })

  it("full 档保留完整状态字段", async () => {
    const handlers = captureTools("full", [monitorRow])
    expect(handlers["get_monitor_status"]).toBeDefined()
    const result = await handlers["list_monitors"]()
    const text = JSON.stringify(result)
    expect(text).toContain("ep-secret-push-capability")
  })
})
