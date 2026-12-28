import type { ReactNode } from "react"
import { cn } from "@/lib/utils"

export function PanelHeading({
  title, icon, count, hint, actions, className,
}: {
  title: string
  icon?: ReactNode
  count?: number
  hint?: ReactNode
  actions?: ReactNode
  className?: string
}) {
  return (
    <header className={cn("flex min-h-8 items-center gap-2", className)}>
      {icon ? <span aria-hidden className="shrink-0 text-muted-foreground [&>svg]:size-4">{icon}</span> : null}
      <h2 className="kumo-title-section min-w-0">{title}</h2>
      {count !== undefined ? <span className="kumo-badge kumo-badge-neutral">{count}</span> : null}
      {hint}
      {actions ? <div className="ml-auto shrink-0">{actions}</div> : null}
    </header>
  )
}
