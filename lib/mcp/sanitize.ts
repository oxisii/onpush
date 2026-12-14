import type { Channel } from "@/lib/db/schema/channels"
import type { Following } from "@/lib/db/schema/followings"
import type { Integration } from "@/lib/db/schema/integrations"
import type { FollowingSourceAddress } from "@/lib/following/source"
import { normalizeSubscribedEventsJson } from "@/lib/channels/events"
import { redactUrlForDisplay } from "@/lib/url-redact"

export function maskUrl(url: string | null): string | null {
  if (!url) return null
  try {
    const u = new URL(url)
    return `${u.origin}/…`
  } catch {
    return "…"
  }
}

export function sanitizeChannel(ch: Channel) {
  return {
    id: ch.id,
    name: ch.name,
    type: ch.type,
    status: ch.status,
    createdAt: ch.createdAt,
    webhook: maskUrl(ch.webhook),
    corpId: ch.corpId,
    agentId: ch.agentId,
    chatId: ch.chatId,
    subscribedEvents: normalizeSubscribedEventsJson(ch.subscribedEvents),
    silentEnabled: ch.silentEnabled,
    silentStart: ch.silentStart,
    silentEnd: ch.silentEnd,
  }
}

export function sanitizeIntegration(i: Integration) {
  return {
    ...i,
    secret: i.secret ? `${i.secret.slice(0, 6)}…` : i.secret,
  }
}

export function sanitizeFollowingSourceUrl(url: string): string {
  return redactUrlForDisplay(url)
}

export function sanitizeFollowingRow(f: Following) {
  return {
    id: f.id,
    name: f.name,
    type: f.type,
    sourceUrl: sanitizeFollowingSourceUrl(f.sourceUrl),
    sourceLabel: sanitizeFollowingSourceUrl(f.sourceLabel),
    latestItemUrl: f.latestItemUrl ? sanitizeFollowingSourceUrl(f.latestItemUrl) : null,
    rsshubTarget: f.rsshubTarget,
    rsshubIdentifier: f.rsshubIdentifier,
    notify: f.notify,
    includePrerelease: f.includePrerelease,
    checkIntervalMinutes: f.checkIntervalMinutes,
    status: f.status,
    consecutiveFailures: f.consecutiveFailures,
    lastError: f.lastError,
    lastCheckedAt: f.lastCheckedAt,
    lastPushedAt: f.lastPushedAt,
    latestItemTitle: f.latestItemTitle,
    createdAt: f.createdAt,
    updatedAt: f.updatedAt,
  }
}

export function safeHostname(url: string) {
  try {
    return new URL(url).hostname
  } catch {
    return ""
  }
}

export function followingSourceChanged(
  address: FollowingSourceAddress,
  following: { sourceUrl: string; rsshubTarget: string | null; rsshubIdentifier: string | null },
): boolean {
  return (
    address.sourceUrl !== following.sourceUrl ||
    (address.rsshubTarget ?? null) !== (following.rsshubTarget ?? null) ||
    (address.rsshubIdentifier ?? null) !== (following.rsshubIdentifier ?? null)
  )
}
