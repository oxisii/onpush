"use client"

import { useEffect, useState, type ReactNode } from "react"
import { InfoHint } from "@/components/shell/info-hint"
import { RowMeta } from "@/components/shell/row-meta"
import { RowTitle } from "@/components/shell/row-title"
import { TablePanel } from "@/components/shell/table-panel"
import { SelectContent } from "@/components/ui/select"
import { useToast } from "@/components/ui/use-toast"
import { errorText } from "@/components/shell/save-toast"
import { Label } from "@/components/ui/label"
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { useAppTimezone } from "@/components/providers/timezone-provider"
import { relativeTimeText } from "@/lib/relative-time"
import { formatZoneDateTime } from "@/lib/timezone"

export function MonitoringTable({ columns, children }: { columns: string[]; children: ReactNode }) {
  return (
    <TablePanel minWidthClass="" tableClassName="table-fixed">
      <TableHeader>
        <TableRow>
          <TableHead className="lg:w-[12rem]">名称</TableHead>
          {columns.map((column, index) => (
            <TableHead key={column} className={index === 3 ? "hidden lg:table-cell" : "hidden lg:table-cell lg:w-[7rem]"}>
              {column}
            </TableHead>
          ))}
          <TableHead className="w-16 text-right"><span className="sr-only">操作</span></TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>{children}</TableBody>
    </TablePanel>
  )
}

export function MonitoringRow({
  name, status, details, mobileDetails = details, actions,
}: {
  name: string
  status: ReactNode
  details: string[]
  mobileDetails?: string[]
  actions: ReactNode
}) {
  return (
    <TableRow>
      <TableCell className="font-medium text-foreground lg:h-14">
        <RowTitle name={<span title={name}>{name}</span>} leading={status} />
        <RowMeta className="grid grid-cols-2">
          {mobileDetails.map((detail, index) => <span className="truncate" key={index}>{detail}</span>)}
        </RowMeta>
      </TableCell>
      {details.map((detail, index) => (
        <TableCell key={index} title={detail} className="hidden truncate text-muted-foreground lg:table-cell">
          {detail}
        </TableCell>
      ))}
      <TableCell>{actions}</TableCell>
    </TableRow>
  )
}

export function MonitoringField({ id, label, hint, children }: {
  id: string
  label: string
  hint?: string
  children: ReactNode
}) {
  return (
    <div className="grid gap-1.5">
      <div className="flex items-center gap-1">
        <Label htmlFor={id}>{label}</Label>
        {hint && <InfoHint label={`${label}说明`}>{hint}</InfoHint>}
      </div>
      {children}
    </div>
  )
}

export function monitoringTime(value: string | null, timezone: string, now: Date, fallback: string) {
  if (!value) return fallback
  const date = new Date(value.includes("T") ? value : value.replace(" ", "T") + "Z")
  if (!Number.isFinite(date.getTime())) return fallback
  const minutesUntil = Math.ceil((date.getTime() - now.getTime()) / 60_000)
  if (minutesUntil <= 0) return relativeTimeText(date, timezone, now) ?? fallback
  if (minutesUntil < 60) return `${minutesUntil} 分钟后`
  if (minutesUntil < 1440) return `${Math.floor(minutesUntil / 60)} 小时后`
  if (minutesUntil < 15 * 1440) return `${Math.floor(minutesUntil / 1440)} 天后`
  return formatZoneDateTime(date, timezone)
}

export async function fetchMonitoring<T>(url: string, init: RequestInit, fallback: string): Promise<T> {
  const response = await fetch(url, init)
  const data: unknown = await response.json().catch(() => null)
  if (!response.ok || data === null) {
    const error = data && typeof data === "object" && "error" in data ? data.error : null
    const message = typeof error === "string" ? error.trim().replace(/[。．.]+$/u, "") : fallback
    throw new Error(message || fallback)
  }
  return data as T
}

export function MonitoringSelectContent({ children }: { children: ReactNode }) {
  return <SelectContent side="bottom" avoidCollisions={false}>{children}</SelectContent>
}

export function useMonitoringAction() {
  const { toast } = useToast()
  const [pending, setPending] = useState(false)

  async function perform(action: () => Promise<void>, failure: string) {
    setPending(true)
    try {
      await action()
    } catch (error) {
      toast({
        title: failure,
        description: errorText(error, "请稍后重试"),
        variant: "destructive",
      })
    } finally {
      setPending(false)
    }
  }

  return { pending, perform }
}

export function useMonitoringClock(renderedAt: number) {
  const timezone = useAppTimezone()
  const [now, setNow] = useState(() => new Date(renderedAt))

  useEffect(() => {
    const update = () => setNow(new Date())
    update()
    const timer = window.setInterval(update, 60_000)
    return () => window.clearInterval(timer)
  }, [])

  return { timezone, now }
}
