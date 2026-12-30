"use client"

import Link from "next/link"
import { useState } from "react"
import { Button } from "@/components/ui/button"
import { PageToolbar, ToolbarButton } from "@/components/shell/page-toolbar"
import { Input } from "@/components/ui/input"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Select,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { RowActions } from "@/components/shell/row-actions"
import { RowStatusDot } from "@/components/shell/row-status-dot"
import { isValidCron } from "@/lib/monitors/cron"
import { pauseToggleLabel } from "@/lib/pause-toggle"
import { MonitoringTable, MonitoringRow, MonitoringField, MonitoringSelectContent, fetchMonitoring, monitoringTime, useMonitoringAction, useMonitoringClock } from "@/components/monitoring-ui"
import { useToast } from "@/components/ui/use-toast"
import type { Heartbeat } from "@/lib/db/schema/monitors"
import { EmptyScreen } from "@/components/shell/empty-screen"

interface Target {
  id: string
  name: string
}

interface FormState {
  name: string
  cron: string
  targetId: string
}

const emptyForm: FormState = { name: "", cron: "*/5 * * * *", targetId: "" }

export function HeartbeatsManager({
  initial,
  endpoints,
  renderedAt,
}: {
  initial: Heartbeat[]
  endpoints: Target[]
  renderedAt: number
}) {
  const { toast } = useToast()
  const { timezone, now } = useMonitoringClock(renderedAt)
  const [list, setList] = useState<Heartbeat[]>(initial)
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState<Heartbeat | null>(null)
  const [form, setForm] = useState<FormState>(emptyForm)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const { pending, perform } = useMonitoringAction()

  function openCreate() {
    setEditing(null)
    setForm({ ...emptyForm })
    setError("")
    setOpen(true)
  }

  function openEdit(h: Heartbeat) {
    setEditing(h)
    setForm({
      name: h.name,
      cron: h.cron,
      targetId: h.targetId ?? "",
    })
    setError("")
    setOpen(true)
  }

  async function submit() {
    setBusy(true)
    setError("")
    try {
      if (!isValidCron(form.cron)) throw new Error("请填写有效的打卡计划")
      const body = {
        name: form.name,
        cron: form.cron,
        targetType: form.targetId ? "endpoint" : null,
        targetId: form.targetId || null,
      }
      const updated = await fetchMonitoring<Heartbeat>(
        editing ? `/api/monitors/heartbeats/${editing.id}` : "/api/monitors/heartbeats",
        {
          method: editing ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
        "保存失败",
      )
      setList((prev) => editing ? prev.map((row) => row.id === updated.id ? updated : row) : [updated, ...prev])
      setOpen(false)
      toast({ title: "已保存" })
    } catch (e) {
      setError(e instanceof Error ? e.message : "保存失败")
    } finally {
      setBusy(false)
    }
  }

  function remove(h: Heartbeat) {
    if (!window.confirm(`删除心跳「${h.name}」？之后不再接收漏报通知，无法恢复`)) return
    return perform(async () => {
      await fetchMonitoring(`/api/monitors/heartbeats/${h.id}`, { method: "DELETE" }, "删除失败")
      setList((prev) => prev.filter((row) => row.id !== h.id))
      toast({ title: "已删除" })
    }, "删除失败")
  }

  function togglePause(h: Heartbeat) {
    return perform(async () => {
      const updated = await fetchMonitoring<Heartbeat>(`/api/monitors/heartbeats/${h.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isActive: !h.isActive }),
      }, "状态更新失败")
      setList((prev) => prev.map((row) => row.id === updated.id ? updated : row))
      toast({ title: updated.isActive ? "已恢复" : "已暂停" })
    }, "状态更新失败")
  }

  function copyAddress(h: Heartbeat) {
    return perform(async () => {
      await navigator.clipboard.writeText(new URL(`/hb/${h.id}`, window.location.origin).href)
      toast({ title: "打卡地址已复制" })
    }, "复制失败")
  }

  return (
    <div>
      <PageToolbar
        className="flex-row items-center justify-between"
        start={<Link href="/monitors" className="text-sm text-kumo-link hover:underline">健康检查 →</Link>}
        actions={<ToolbarButton onClick={openCreate}>新建</ToolbarButton>}
      />
      {list.length === 0 ? (
        <EmptyScreen headline="暂无心跳" description="新建心跳，接收任务漏报通知" />
      ) : (
        <MonitoringTable columns={["打卡计划", "下次到期", "上次打卡", "推送目标"]}>
          {list.map((h) => {
            const due = monitoringTime(h.nextDueAt, timezone, now, "—")
            const ping = monitoringTime(h.lastPingAt, timezone, now, "从未打卡")
            const target = endpoints.find((endpoint) => endpoint.id === h.targetId)?.name
            const status = !h.isActive ? { label: "已暂停", tone: "neutral" } as const
              : h.missedNotifiedAt ? { label: "未按时打卡", tone: "danger" } as const
              : h.lastPingAt ? { label: "已打卡", tone: "success" } as const
              : { label: "待打卡", tone: "neutral" } as const
            return (
              <MonitoringRow
                key={h.id}
                name={h.name}
                status={<RowStatusDot {...status} detail={`上次打卡：${ping}`} />}
                details={[h.cron, h.isActive ? due : "—", ping, target ?? "不推送"]}
                mobileDetails={[h.cron, h.isActive ? `到期 ${due}` : "到期 —", h.lastPingAt ? `打卡 ${ping}` : ping, target ?? "不推送"]}
                actions={<RowActions disabled={pending} actions={[
                  { label: pauseToggleLabel(!h.isActive), onSelect: () => togglePause(h) },
                  { label: "复制地址", onSelect: () => copyAddress(h) },
                  { label: "编辑", onSelect: () => openEdit(h) },
                  { label: "删除", onSelect: () => remove(h), danger: true },
                ]} />}
              />
            )
          })}
        </MonitoringTable>
      )}

      <Dialog open={open} onOpenChange={(next) => !busy && setOpen(next)}>
        <DialogContent className="sm:max-w-[480px]">
          <DialogHeader>
            <DialogTitle>{editing ? "编辑心跳" : "新建心跳"}</DialogTitle>
            <DialogDescription className="sr-only">设置打卡计划和通知</DialogDescription>
          </DialogHeader>
          <form className="grid gap-4" onSubmit={(event) => {
            event.preventDefault()
            if (!busy) void submit()
          }}>
            <div className="grid gap-3 py-2">
              <MonitoringField id="heartbeat-name" label="名称">
                <Input id="heartbeat-name" required maxLength={100} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="每小时备份" />
              </MonitoringField>
              <MonitoringField id="heartbeat-cron" label="打卡计划" hint="按分、时、日、月、周填写，例如 */5 * * * * 表示每 5 分钟打卡，保存后可从操作菜单复制打卡地址">
                <Input id="heartbeat-cron" required
                  className="font-mono text-xs"
                  value={form.cron}
                  onChange={(e) => setForm({ ...form, cron: e.target.value })}
                  placeholder="*/5 * * * *"
                />
              </MonitoringField>
              <MonitoringField id="heartbeat-target" label="推送目标">
                <Select value={form.targetId || "none"} onValueChange={(v) => setForm({ ...form, targetId: v === "none" ? "" : v })}>
                  <SelectTrigger id="heartbeat-target"><SelectValue placeholder="不推送" /></SelectTrigger>
                  <MonitoringSelectContent>
                    <SelectItem value="none">不推送</SelectItem>
                    {endpoints.map((t) => (
                      <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>
                    ))}
                  </MonitoringSelectContent>
                </Select>
              </MonitoringField>
              {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
            </div>
            <DialogFooter>
              <Button type="button" disabled={busy} variant="outline" onClick={() => setOpen(false)}>取消</Button>
              <Button type="submit" disabled={busy}>{busy ? "保存中…" : "保存"}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}
