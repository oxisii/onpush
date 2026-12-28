import type { ComponentType } from "react"
import {
  BellRing,
  Braces,
  CalendarClock,
  HeartPulse,
  History,
  KeyRound,
  MonitorCheck,
  Rss,
  Webhook,
  type KeylineIconProps,
} from "@/components/keyline-icons"

export type NavMetrics = Partial<Record<string, { count: number; attention: number }>>

type AdminNavItem = {
  /** Stable id. Adding a page is setting `href` or appending an item. */
  key: string
  label: string
  /**
   * Real route. Optional so a reserved slot can be listed before its page
   * exists: the shell skips items without `href`, so they are not links and
   * this file does not create pages.
   */
  href?: string
  icon: ComponentType<KeylineIconProps>
}

export type AdminNavGroup = {
  key: string
  label: string
  icon: ComponentType<KeylineIconProps>
  items: AdminNavItem[]
}

/**
 * Admin navigation. Three groups: 监控 (health checks, heartbeats,
 * following), 推送 (endpoints, channels, schedules) and 集成
 * (webhook integrations, MCP keys). Grouping and entry placement only — every
 * page keeps its own route and behavior.
 */
const ADMIN_NAV: AdminNavGroup[] = [
  {
    key: "monitor",
    label: "监控",
    icon: MonitorCheck,
    items: [
      { key: "monitors", label: "健康检查", href: "/monitors", icon: MonitorCheck },
      { key: "heartbeat", label: "心跳监控", href: "/monitors/heartbeats", icon: HeartPulse },
      { key: "following", label: "追踪", href: "/following", icon: Rss },
    ],
  },
  {
    key: "push",
    label: "推送",
    icon: BellRing,
    items: [
      { key: "endpoints", label: "推送接口", href: "/endpoints", icon: Braces },
      { key: "channels", label: "通知渠道", href: "/channels", icon: BellRing },
      { key: "schedules", label: "定时推送", href: "/schedules", icon: CalendarClock },
      { key: "push-history", label: "推送历史", href: "/push-history", icon: History },
    ],
  },
  {
    key: "integrations",
    label: "集成",
    icon: Webhook,
    items: [
      { key: "integrations", label: "Webhook 集成", href: "/integrations", icon: Webhook },
      { key: "mcp-keys", label: "MCP 密钥", href: "/mcp-keys", icon: KeyRound },
    ],
  },
]

type LiveAdminNavItem = AdminNavItem & { href: string }

type LiveAdminNavGroup = Omit<AdminNavGroup, "items"> & {
  items: LiveAdminNavItem[]
}

/** Groups and items the sidebar actually renders; items without `href` are skipped. */
export function visibleAdminNav(groups: AdminNavGroup[] = ADMIN_NAV): LiveAdminNavGroup[] {
  return groups
    .map((group) => ({
      ...group,
      items: group.items.filter((item): item is LiveAdminNavItem => Boolean(item.href)),
    }))
    .filter((group) => group.items.length > 0)
}
