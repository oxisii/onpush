import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { buildMcpContext, registerTools, type McpContext, type McpMeta } from "./tools"
import type { PushDb } from "@/lib/push"
import type { McpKeyTier } from "@/lib/db/schema/mcp-keys"

const MCP_SERVER_NAME = "onpush"
const MCP_SERVER_VERSION = "0.3.0"

export async function createMcpServer(
  db: PushDb,
  tier: McpKeyTier,
  meta?: McpMeta,
): Promise<McpServer | null> {
  const ctx: McpContext | null = await buildMcpContext(db, tier, meta)
  if (!ctx) return null
  const server = new McpServer(
    { name: MCP_SERVER_NAME, version: MCP_SERVER_VERSION },
    { capabilities: { tools: {} } },
  )
  registerTools(server, ctx)
  return server
}
