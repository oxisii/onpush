"use client"

import { InfoHint } from "@/components/shell/info-hint"
import { Label } from "@/components/ui/label"
import { cn } from "@/lib/utils"

export function SettingsGrid({
  children,
  className,
}: {
  children: React.ReactNode
  className?: string
}) {
  return <div className={cn("grid grid-cols-1 items-start gap-4 lg:grid-cols-2", className)}>{children}</div>
}

export function SettingsSection({
  title,
  hint,
  children,
  className,
  columns = 1,
  contentClassName,
}: {
  title: string
  hint?: React.ReactNode
  children: React.ReactNode
  className?: string
  columns?: 1 | 2 | 3
  contentClassName?: string
}) {
  return (
    <section className={cn("kumo-panel min-w-0 p-4 sm:p-5", className)}>
      <div className="mb-3 flex items-center gap-1.5">
        <h2 className="kumo-title-section min-w-0 truncate">{title}</h2>
        {hint ? <InfoHint>{hint}</InfoHint> : null}
      </div>
      <div
        className={cn(
          "min-w-0",
          columns === 1
            ? "space-y-3"
            : columns === 3
              ? "grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-3"
              : "grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2",
          contentClassName,
        )}
      >
        {children}
      </div>
    </section>
  )
}

export function SettingsGroup({
  title,
  hint,
  children,
  className,
}: {
  title: string
  hint?: React.ReactNode
  children: React.ReactNode
  className?: string
}) {
  return (
    <div className={cn("min-w-0 space-y-2.5", className)}>
      <div className="flex min-w-0 items-center gap-1.5 border-b border-kumo-hairline pb-2">
        <h3 className="kumo-title-group min-w-0 truncate">{title}</h3>
        {hint ? <InfoHint>{hint}</InfoHint> : null}
      </div>
      <div className="grid gap-2">
        {children}
      </div>
    </div>
  )
}

export function SettingsRow({
  label,
  hint,
  htmlFor,
  children,
  className,
  controlClassName,
}: {
  label: string
  hint?: React.ReactNode
  htmlFor?: string
  children: React.ReactNode
  className?: string
  controlClassName?: string
}) {
  return (
    <div
      className={cn(
        "grid min-w-0 grid-cols-1 items-center gap-x-4 gap-y-1.5 sm:grid-cols-[minmax(5.5rem,8.5rem)_minmax(0,1fr)]",
        className,
      )}
    >
      <div className="flex min-w-0 items-center gap-1.5">
        <Label htmlFor={htmlFor} className="kumo-label">
          {label}
        </Label>
        {hint ? <InfoHint>{hint}</InfoHint> : null}
      </div>
      <div className={cn("flex min-w-0 flex-wrap items-center gap-2", controlClassName)}>{children}</div>
    </div>
  )
}

export function SettingsField({
  label,
  hint,
  htmlFor,
  className,
  children,
}: {
  label: string
  hint?: React.ReactNode
  htmlFor?: string
  className?: string
  children: React.ReactNode
}) {
  return (
    <div
      className={cn(
        "grid min-w-0 grid-cols-[minmax(0,1fr)_7.5rem] items-center gap-x-3",
        className,
      )}
    >
      <div className="flex min-w-0 items-center gap-1.5">
        <Label htmlFor={htmlFor} className="kumo-label min-w-0 truncate">
          {label}
        </Label>
        {hint ? <InfoHint>{hint}</InfoHint> : null}
      </div>
      <div className="flex min-w-0 items-center justify-end gap-2">{children}</div>
    </div>
  )
}
