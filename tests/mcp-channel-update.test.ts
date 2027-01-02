import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { describe, expect, it, vi } from "vitest"
import { CHANNEL_TYPES } from "@/lib/channels"
import type { McpContext } from "@/lib/mcp/context"
import type { ToolResult } from "@/lib/mcp/tool-result"
import { registerChannelWriteTools } from "@/lib/mcp/tools/channels"

function registerUpdate() {
  type UpdateHandler = (input: { id: string; name?: string; webhook?: string | null }) => Promise<ToolResult>
  const handlers = new Map<string, UpdateHandler>()
  const server = {
    registerTool(name: string, _config: unknown, handler: UpdateHandler) {
      handlers.set(name, handler)
    },
  } as unknown as McpServer
  const channel = {
    id: "channel-1",
    userId: "user-1",
    type: CHANNEL_TYPES.WEBHOOK,
    name: "Original",
    webhook: "https://example.com/hook",
    status: "active",
    secret: null,
  }
  const set = vi.fn((patch: Partial<typeof channel>) => ({
    where: () => ({ returning: async () => [{ ...channel, ...patch }] }),
  }))
  registerChannelWriteTools(server, {
    ownerId: channel.userId,
    tier: "full",
    db: {
      query: { channels: { findFirst: async () => channel } },
      update: () => ({ set }),
    },
  } as unknown as McpContext)
  return { update: handlers.get("update_channel")!, set }
}

describe("MCP channel updates", () => {
  it("validates a partial update with the existing channel type and writes only the patch", async () => {
    const { update, set } = registerUpdate()
    const result = await update({ id: "channel-1", name: "Renamed" })

    expect(result.isError).toBeUndefined()
    expect(JSON.parse(result.content[0].text)).toMatchObject({ id: "channel-1", name: "Renamed" })
    expect(set).toHaveBeenCalledWith({ name: "Renamed", subscribedEvents: undefined })
  })

  it("rejects clearing a required webhook", async () => {
    const { update, set } = registerUpdate()
    const result = await update({ id: "channel-1", webhook: null })

    expect(result.isError).toBe(true)
    expect(set).not.toHaveBeenCalled()
  })
})
