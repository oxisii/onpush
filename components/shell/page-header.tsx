"use client"

import { createPortal } from "react-dom"
import { InfoHint } from "@/components/shell/info-hint"
import { useShellSlots } from "@/components/shell/shell-slots"
import { cn } from "@/lib/utils"

export function PageHeader({
  title,
  description,
  details,
  actions,
  className,
}: {
  title: string
  description?: string
  details?: string
  actions?: React.ReactNode
  className?: string
}) {
  const slots = useShellSlots()
  const titleNode = (
    <div className="shell-heading">
      <h1 className="kumo-title-page truncate">{title}</h1>
      {details ? <InfoHint>{details}</InfoHint> : null}
      {description ? <p className="shell-subtitle" title={description}>{description}</p> : null}
    </div>
  )
  const actionsNode = actions ? (
    <div className="flex shrink-0 items-center gap-2">{actions}</div>
  ) : null

  if (slots) {
    if (!slots.title) return null
    return (
      <>
        {createPortal(titleNode, slots.title)}
        {actionsNode && slots.actions ? createPortal(actionsNode, slots.actions) : null}
      </>
    )
  }

  return (
    <div
      className={cn(
        "mb-5 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between",
        className,
      )}
    >
      <div className="min-w-0">{titleNode}</div>
      {actionsNode}
    </div>
  )
}
