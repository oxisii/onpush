"use client"

import * as Tooltip from "@radix-ui/react-tooltip"
import { cn } from "@/lib/utils"

const toneClasses = {
  success: "bg-[oklch(var(--kumo-success))]",
  neutral: "bg-muted-foreground",
  danger: "bg-[oklch(var(--kumo-text-danger))]",
  warning: "bg-[oklch(var(--kumo-text-warning))]",
} as const

export type RowStatusTone = keyof typeof toneClasses

export function RowStatusDot({
  label,
  tone,
  detail,
  error,
}: {
  label: string
  tone: RowStatusTone
  detail?: string
  error?: string | null
}) {
  const summary = error?.trim().replace(/[。．.]+$/u, "")

  return (
    <Tooltip.Provider>
      <Tooltip.Root>
        <Tooltip.Trigger
          type="button"
          aria-label={label}
          title={label}
          className="-ml-1 inline-flex size-5 shrink-0 items-center justify-center rounded-full focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"
        >
          <span aria-hidden="true" className={cn("size-2 rounded-full", toneClasses[tone])} />
        </Tooltip.Trigger>
        <Tooltip.Portal>
          <Tooltip.Content
            side="bottom"
            align="start"
            sideOffset={4}
            collisionPadding={12}
            className="z-50 max-w-[min(18rem,calc(100vw-24px))] whitespace-normal break-words rounded-md border border-kumo-hairline bg-popover px-3 py-2 text-xs text-popover-foreground shadow-kumo"
          >
            <div className="font-medium">{label}</div>
            {detail ? <div className="mt-1 text-muted-foreground">{detail}</div> : null}
            {summary ? <div className="mt-1">错误：{summary}</div> : null}
          </Tooltip.Content>
        </Tooltip.Portal>
      </Tooltip.Root>
    </Tooltip.Provider>
  )
}
