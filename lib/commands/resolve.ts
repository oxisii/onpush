import { CHANNEL_LABELS, type ChannelType } from "@/lib/channels"
import type { channels } from "@/lib/db/schema/channels"

export type ChannelRow = typeof channels.$inferSelect

const CHANNEL_SUFFIX_WORDS = ["渠道", "通道", "机器人", "通知", "推送", "bot"]

const TYPE_ALIASES: ReadonlyArray<{ pattern: RegExp; type: ChannelType }> = [
  { pattern: /(个人)?微信|weixin|^wx$/i, type: "weixin" },
  { pattern: /飞书|feishu|lark/i, type: "feishu" },
  { pattern: /电报|telegram|^tg$/i, type: "telegram" },
  { pattern: /bark/i, type: "bark" },
  { pattern: /cmcc|移动云|和留言/i, type: "cmcc" },
  { pattern: /^qq$|腾讯qq/i, type: "qq" },
  { pattern: /钉钉|dingtalk/i, type: "dingtalk" },
  { pattern: /企业微信应用|wecom_app/i, type: "wecom_app" },
  { pattern: /企业微信|wecom/i, type: "wecom" },
  { pattern: /discord/i, type: "discord" },
  { pattern: /webhook/i, type: "webhook" },
]

export function normalizeChannelQuery(raw: string): string {
  let text = raw.trim().toLowerCase()
  let changed = true
  while (changed) {
    changed = false
    for (const suffix of CHANNEL_SUFFIX_WORDS) {
      if (text.endsWith(suffix) && text.length > suffix.length) {
        text = text.slice(0, -suffix.length).trim()
        changed = true
      }
    }
  }
  return text.replace(/\s+/g, "")
}

export function matchChannelsByName(query: string, rows: ChannelRow[]): ChannelRow[] {
  const q = normalizeChannelQuery(query)
  if (!q) return []
  const typeHits = TYPE_ALIASES.filter((alias) => alias.pattern.test(q)).map((alias) => alias.type)
  const matched = new Set<string>()
  for (const row of rows) {
    const nameCompact = row.name.toLowerCase().replace(/\s+/g, "")
    if (nameCompact === q || nameCompact.includes(q) || q.includes(nameCompact)) {
      matched.add(row.id)
      continue
    }
    if (typeHits.includes(row.type as ChannelType)) {
      matched.add(row.id)
      continue
    }
    const label = (CHANNEL_LABELS[row.type as ChannelType] ?? "").toLowerCase().replace(/\s+/g, "")
    if (label && (label.includes(q) || q.includes(label))) matched.add(row.id)
  }
  return rows.filter((row) => matched.has(row.id))
}

export function matchRowsByName<T extends { id: string; name: string }>(query: string, rows: T[]): T[] {
  const q = query.trim().toLowerCase().replace(/\s+/g, "")
  if (!q) return []
  return rows.filter((row) => {
    const name = row.name.toLowerCase().replace(/\s+/g, "")
    return name === q || name.includes(q) || q.includes(name)
  })
}

export function candidateNames(rows: ReadonlyArray<{ name: string }>, limit = 10): string {
  return rows.slice(0, limit).map((row) => row.name).join("、")
}
