import { getCloudflareContext } from "@opennextjs/cloudflare"
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { readRsshubConfig } from "@/lib/following/rsshub-config"
import { testRsshubInstance } from "@/lib/following/rsshub"
import { getStatusPageData } from "@/lib/monitors/status"
import { queryStatusSummary } from "@/lib/queries"
import type { McpContext } from "../context"
import { guardScope } from "../guard"
import { ok } from "../tool-result"

export function registerStatusReadTools(server: McpServer, ctx: McpContext) {
  const { db, ownerId, tier } = ctx

  server.registerTool(
    "get_status_summary",
    {
      description: "获取服务、监控、通知渠道、心跳与追踪的当前状态汇总（不含任何密钥与凭据）",
      inputSchema: {},
    },
    guardScope(ctx, "read:status", async () => {
      return ok(await queryStatusSummary(db, ownerId, { includeTarget: tier === "full" }))
    }),
  )

  server.registerTool(
    "get_status_page",
    {
      description: "获取状态页数据（与 /status 同口径）：活跃监控、总体状态、24h/30d 可用率、进行中故障、30 天故障记录",
      inputSchema: {},
    },
    guardScope(ctx, "read:status", async () => {
      return ok(await getStatusPageData(db))
    }),
  )
}

export function registerMiscWriteTools(server: McpServer, ctx: McpContext) {
  server.registerTool(
    "test_rsshub",
    {
      description: "测试 RSSHub 实例连接（GET <实例地址>/healthz，使用部署注入的配置，不返回密钥）",
      inputSchema: {},
    },
    guardScope(ctx, "admin:write", async () => {
      const config = readRsshubConfig(getCloudflareContext().env)
      if (!config) {
        return ok({
          ok: false,
          status: null,
          message: "未配置 RSSHub 实例：请在 GitHub 仓库机密里添加 RSSHUB_BASE_URL 并重新部署",
        })
      }
      const result = await testRsshubInstance(config.baseUrl, config.accessKey)
      return ok(result)
    }),
  )
}
