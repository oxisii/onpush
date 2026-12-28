import type { ReactNode } from "react"

import { cn } from "@/lib/utils"

export type StatusTone = "success" | "pending" | "idle" | "danger"

const TONE_CLASS: Record<StatusTone, string> = {
  success: "kumo-status-success",
  pending: "kumo-status-pending",
  idle: "kumo-status-idle",
  danger: "border-destructive/30 bg-destructive/10 text-kumo-text-danger",
}

interface StatusBadgeProps {
  tone?: StatusTone
  className?: string
  children: ReactNode
}

export function StatusBadge({ tone = "idle", className, children }: StatusBadgeProps) {
  return (
    <span className={cn("kumo-status", TONE_CLASS[tone], className)}>
      <span className="kumo-status-dot" aria-hidden="true" />
      {children}
    </span>
  )
}
