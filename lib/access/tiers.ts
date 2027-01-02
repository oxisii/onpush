import { MCP_KEY_TIERS, type McpKey, type McpKeyTier } from "@/lib/db/schema/mcp-keys"
import { verifyMcpKey } from "@/lib/mcp/keys"
import type { PushDb } from "@/lib/push"

export type AccessTier = McpKeyTier
export const ACCESS_TIERS = MCP_KEY_TIERS
export const DEFAULT_ACCESS_TIER: AccessTier = "readonly"

export const ACCESS_SCOPES = [
  "read:followings",
  "read:push_history",
  "read:status",
  "read:monitors",
  "read:heartbeats",
  "read:channels",
  "push:send",
  "admin:write",
] as const
export type AccessScope = (typeof ACCESS_SCOPES)[number]

const READONLY_SCOPES: ReadonlySet<AccessScope> = new Set([
  "read:followings",
  "read:push_history",
  "read:status",
  "read:monitors",
  "read:heartbeats",
  "read:channels",
])

const PUSH_SCOPES: ReadonlySet<AccessScope> = new Set([
  "push:send",
  "read:channels",
  "read:monitors",
])

const FULL_SCOPES: ReadonlySet<AccessScope> = new Set(ACCESS_SCOPES)

const TIER_SCOPE_MAP: Record<AccessTier, ReadonlySet<AccessScope>> = {
  readonly: READONLY_SCOPES,
  push: PUSH_SCOPES,
  full: FULL_SCOPES,
}

export const ACCESS_TIER_LABELS: Record<AccessTier, string> = {
  readonly: "只读（readonly）",
  push: "推送（push）",
  full: "全部（full）",
}

export const ACCESS_TIER_SHORT_LABELS: Record<AccessTier, string> = {
  readonly: "只读",
  push: "推送",
  full: "全部",
}

export const ACCESS_TIER_OPTION_LABELS: Record<AccessTier, string> = {
  readonly: "只读（readonly）：查追踪、历史与状态，不可推送与写入",
  push: "修改·推送（push）：发推送与基础渠道/监控列表",
  full: "修改·全部（full）：全部查询、推送与管理功能",
}

export const ACCESS_TIER_SCOPE_HINT =
  "权限分为只读与修改两类（新建默认只读）。只读（readonly）：仅只读查询追踪与条目、推送历史、服务/监控/渠道/心跳状态（12 个工具），不可推送、不可写入，不返回凭据与推送目标 ID；修改·推送（push）：仅发推送与基础渠道/监控列表（3 个工具）；修改·全部（full）：全部查询、推送与管理功能（45 个工具）"

export class AccessDeniedError extends Error {
  readonly tier: AccessTier
  readonly requiredScope: AccessScope

  constructor(tier: AccessTier, requiredScope: AccessScope) {
    super(`当前密钥档位（${tier}）无权执行此操作`)
    this.name = "AccessDeniedError"
    this.tier = tier
    this.requiredScope = requiredScope
  }
}

export function isValidAccessTier(value: unknown): value is AccessTier {
  return typeof value === "string" && (ACCESS_TIERS as readonly string[]).includes(value)
}

export function tierScopes(tier: AccessTier): ReadonlySet<AccessScope> {
  return TIER_SCOPE_MAP[tier] ?? new Set()
}

export function tierHasScope(tier: AccessTier, scope: AccessScope): boolean {
  return tierScopes(tier).has(scope)
}

export function tierCanPush(tier: AccessTier): boolean {
  return tierHasScope(tier, "push:send")
}

export function tierCanWrite(tier: AccessTier): boolean {
  return tierHasScope(tier, "admin:write")
}

export function tierIsReadonly(tier: AccessTier): boolean {
  return tier === "readonly"
}

export function assertTierScope(tier: AccessTier, scope: AccessScope): void {
  if (!tierHasScope(tier, scope)) {
    throw new AccessDeniedError(tier, scope)
  }
}

export interface VerifiedAccessToken {
  key: McpKey
  tier: AccessTier
  scopes: ReadonlySet<AccessScope>
}

export async function verifyAccessToken(
  db: PushDb,
  rawToken: string,
  requiredScope?: AccessScope,
): Promise<VerifiedAccessToken | null> {
  const key = await verifyMcpKey(db, rawToken)
  if (!key || !isValidAccessTier(key.tier)) return null
  const scopes = tierScopes(key.tier)
  if (requiredScope && !scopes.has(requiredScope)) return null
  return { key, tier: key.tier, scopes }
}
