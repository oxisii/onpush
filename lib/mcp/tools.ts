import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import type { McpContext } from "./context"
import { registerPushTools } from "./tools/push"
import { registerListChannelsTool, registerChannelWriteTools } from "./tools/channels"
import { registerMonitorListTools, registerMonitorWriteTools } from "./tools/monitors"
import { registerEndpointTools } from "./tools/endpoints"
import { registerHeartbeatTools } from "./tools/heartbeats"
import { registerScheduleTools } from "./tools/schedules"
import { registerIntegrationTools } from "./tools/integrations"
import { registerFollowingTools } from "./tools/followings"
import { registerMiscTools } from "./tools/misc"

export { buildMcpContext } from "./context"
export type { McpContext, McpMeta } from "./context"

export function registerTools(server: McpServer, ctx: McpContext) {
  registerPushTools(server, ctx)
  registerListChannelsTool(server, ctx)
  registerMonitorListTools(server, ctx)
  if (ctx.tier !== "full") return
  registerEndpointTools(server, ctx)
  registerChannelWriteTools(server, ctx)
  registerMonitorWriteTools(server, ctx)
  registerHeartbeatTools(server, ctx)
  registerScheduleTools(server, ctx)
  registerIntegrationTools(server, ctx)
  registerFollowingTools(server, ctx)
  registerMiscTools(server, ctx)
}
