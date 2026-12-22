import { describe, expect, it } from "vitest"
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { registerTools } from "@/lib/mcp/tools"
import type { McpContext } from "@/lib/mcp/context"
import type { McpKeyTier } from "@/lib/db/schema/mcp-keys"

function registeredTools(tier: McpKeyTier): string[] {
  const names: string[] = []
  const server = {
    registerTool: (name: string) => {
      names.push(name)
    },
  } as unknown as McpServer
  const ctx = {
    db: {} as never,
    ownerId: "u1",
    tier,
    source: { type: "mcp", userId: "u1" },
  } as McpContext
  registerTools(server, ctx)
  return names
}

describe("MCP 两档权限门槛", () => {
  it("push 档只注册推送与最小监控列表工具", () => {
    expect(registeredTools("push")).toEqual([
      "send_push",
      "list_channels",
      "list_monitors",
    ])
  })

  it("push 档看不到关注、接口、计划、集成等 full 档工具", () => {
    const names = registeredTools("push")
    const fullOnly = [
      "get_monitor_status",
      "list_followings",
      "get_following",
      "create_following",
      "update_following",
      "delete_following",
      "toggle_following",
      "run_following",
      "list_endpoints",
      "create_endpoint",
      "list_push_history",
      "create_channel",
      "update_channel",
      "delete_channel",
      "test_channel",
      "create_monitor",
      "run_monitor",
      "list_schedules",
      "list_integrations",
      "list_heartbeats",
      "get_status_page",
    ]
    for (const name of fullOnly) {
      expect(names).not.toContain(name)
    }
  })

  it("full 档全量注册，且完整包含 push 档的全部工具", () => {
    const push = registeredTools("push")
    const full = registeredTools("full")
    expect(full.length).toBeGreaterThan(push.length)
    for (const name of push) {
      expect(full).toContain(name)
    }
    for (const name of ["list_followings", "create_following", "run_following", "list_endpoints", "create_schedule"]) {
      expect(full).toContain(name)
    }
  })
})
