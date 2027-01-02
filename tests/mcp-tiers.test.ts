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

describe("MCP 三档权限门槛", () => {
  it("push 档保持不变：只注册推送与最小监控列表工具", () => {
    expect(registeredTools("push")).toEqual([
      "send_push",
      "list_channels",
      "list_monitors",
    ])
  })

  it("push 档看不到只读扩展与 full 档工具", () => {
    const names = registeredTools("push")
    const hidden = [
      "get_monitor_status",
      "list_followings",
      "get_following",
      "list_following_items",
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
      "get_heartbeat",
      "get_heartbeat_status",
      "get_status_summary",
      "get_status_page",
    ]
    for (const name of hidden) {
      expect(names).not.toContain(name)
    }
  })

  it("readonly 档只注册只读查询工具，绝不注册推送与写操作工具", () => {
    const names = registeredTools("readonly")
    expect(names).toEqual([
      "list_channels",
      "list_monitors",
      "get_monitor_status",
      "list_heartbeats",
      "get_heartbeat",
      "get_heartbeat_status",
      "list_followings",
      "get_following",
      "list_following_items",
      "list_push_history",
      "get_status_summary",
      "get_status_page",
    ])
    const forbidden = [
      "send_push",
      "list_endpoints",
      "get_endpoint",
      "create_endpoint",
      "update_endpoint",
      "delete_endpoint",
      "toggle_endpoint",
      "create_channel",
      "update_channel",
      "delete_channel",
      "test_channel",
      "create_monitor",
      "update_monitor",
      "delete_monitor",
      "run_monitor",
      "create_heartbeat",
      "update_heartbeat",
      "delete_heartbeat",
      "list_schedules",
      "create_schedule",
      "update_schedule",
      "delete_schedule",
      "run_schedule",
      "list_integrations",
      "create_integration",
      "update_integration",
      "delete_integration",
      "create_following",
      "update_following",
      "delete_following",
      "toggle_following",
      "run_following",
      "test_rsshub",
    ]
    for (const name of forbidden) {
      expect(names).not.toContain(name)
    }
  })

  it("full 档全量注册，完整包含 readonly 与 push 档的全部工具", () => {
    const push = registeredTools("push")
    const readonly = registeredTools("readonly")
    const full = registeredTools("full")
    expect(full.length).toBeGreaterThan(readonly.length)
    for (const name of [...push, ...readonly]) {
      expect(full).toContain(name)
    }
    for (const name of [
      "list_following_items",
      "get_heartbeat_status",
      "get_status_summary",
      "create_following",
      "run_following",
      "list_endpoints",
      "create_schedule",
    ]) {
      expect(full).toContain(name)
    }
  })
})
