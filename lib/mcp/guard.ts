import { tierHasScope, type AccessScope } from "@/lib/access/tiers"
import type { McpContext } from "./context"
import { fail, type ToolResult } from "./tool-result"

export function guardScope<TArgs>(
  ctx: McpContext,
  scope: AccessScope,
  handler: (args: TArgs) => Promise<ToolResult>,
): (args: TArgs) => Promise<ToolResult> {
  return async (args: TArgs) => {
    if (!tierHasScope(ctx.tier, scope)) {
      return fail(`当前密钥档位（${ctx.tier}）无权执行此操作`)
    }
    return handler(args)
  }
}
