import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { tierHasScope } from "@/lib/access/tiers"
import type { McpContext } from "./context"
import { registerPushTools } from "./tools/push"
import { registerListChannelsTool, registerChannelWriteTools } from "./tools/channels"
import { registerMonitorListTools, registerMonitorWriteTools } from "./tools/monitors"
import { registerEndpointTools } from "./tools/endpoints"
import { registerHeartbeatReadTools, registerHeartbeatWriteTools } from "./tools/heartbeats"
import { registerScheduleTools } from "./tools/schedules"
import { registerIntegrationTools } from "./tools/integrations"
import { registerFollowingReadTools, registerFollowingWriteTools } from "./tools/followings"
import { registerPushHistoryTools } from "./tools/push-history"
import { registerStatusReadTools, registerMiscWriteTools } from "./tools/misc"

export { buildMcpContext } from "./context"
export type { McpContext, McpMeta } from "./context"

export function registerTools(server: McpServer, ctx: McpContext) {
  if (tierHasScope(ctx.tier, "push:send")) {
    registerPushTools(server, ctx)
  }
  if (tierHasScope(ctx.tier, "read:channels")) {
    registerListChannelsTool(server, ctx)
  }
  if (tierHasScope(ctx.tier, "read:monitors")) {
    registerMonitorListTools(server, ctx)
  }
  if (tierHasScope(ctx.tier, "read:heartbeats")) {
    registerHeartbeatReadTools(server, ctx)
  }
  if (tierHasScope(ctx.tier, "read:followings")) {
    registerFollowingReadTools(server, ctx)
  }
  if (tierHasScope(ctx.tier, "read:push_history")) {
    registerPushHistoryTools(server, ctx)
  }
  if (tierHasScope(ctx.tier, "read:status")) {
    registerStatusReadTools(server, ctx)
  }
  if (!tierHasScope(ctx.tier, "admin:write")) return
  registerEndpointTools(server, ctx)
  registerChannelWriteTools(server, ctx)
  registerMonitorWriteTools(server, ctx)
  registerHeartbeatWriteTools(server, ctx)
  registerScheduleTools(server, ctx)
  registerIntegrationTools(server, ctx)
  registerFollowingWriteTools(server, ctx)
  registerMiscWriteTools(server, ctx)
}
