"use client"

import { useState } from "react"
import Link from "next/link"
import { Button } from "@/components/ui/button"
import {
  PageToolbar,
  ToolbarButton,
  ToolbarSecondaryButton,
} from "@/components/shell/page-toolbar"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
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
import { RowStatusDot, type RowStatusTone } from "@/components/shell/row-status-dot"
import { pauseToggleLabel } from "@/lib/pause-toggle"
import { MonitoringTable, MonitoringRow, MonitoringField, MonitoringSelectContent, fetchMonitoring, monitoringTime, useMonitoringAction, useMonitoringClock } from "@/components/monitoring-ui"
import { useToast } from "@/components/ui/use-toast"
import type { CheckResult } from "@/lib/monitors/checks"
import type { Monitor } from "@/lib/db/schema/monitors"
import { EmptyScreen } from "@/components/shell/empty-screen"

const TYPE_LABELS: Record<string, string> = {
  http: "网站",
  tcp: "TCP 端口",
  dns: "DNS 记录",
  api: "多步 API",
}

const STATUS_META: Record<string, { label: string; tone: RowStatusTone }> = {
  up: { label: "正常", tone: "success" },
  down: { label: "故障", tone: "danger" },
  pending: { label: "复查中", tone: "warning" },
  unknown: { label: "未知", tone: "neutral" },
}

const PAUSED_META = { label: "已暂停", tone: "neutral" } as const

const CONFIG_PLACEHOLDER: Record<string, string> = {
  http: '{"url":"https://example.com","method":"GET","expectedStatus":"200-299","keywords":["OK"],"timeoutMs":10000}',
  tcp: '{"host":"example.com","port":443,"timeoutMs":8000}',
  dns: '{"domain":"example.com","recordType":"A","expected":["1.2.3.4"]}',
  api: '{"timeoutMs":10000,"steps":[{"name":"登录","method":"POST","url":"https://api.example.com/login","body":"{}","extract":{"token":"token"}},{"name":"查询","url":"https://api.example.com/data","headers":{"Authorization":"Bearer ${token}"},"keywords":["ok"]}]}',
}

interface Target {
  id: string
  name: string
}

interface FormState {
  name: string
  type: string
  intervalMinutes: string
  targetId: string
  config: string
  isActive: boolean
  isPublic: boolean
}

const emptyForm: FormState = {
  name: "",
  type: "http",
  intervalMinutes: "5",
  targetId: "",
  config: CONFIG_PLACEHOLDER.http,
  isActive: true,
  isPublic: false,
}

export function MonitorsManager({
  initialMonitors,
  endpoints,
  renderedAt,
}: {
  initialMonitors: Monitor[]
  endpoints: Target[]
  renderedAt: number
}) {
  const { toast } = useToast()
  const { timezone, now } = useMonitoringClock(renderedAt)
  const [list, setList] = useState<Monitor[]>(initialMonitors)
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState<Monitor | null>(null)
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

  function openEdit(m: Monitor) {
    setEditing(m)
    let config = m.config
    try {
      config = JSON.stringify(JSON.parse(m.config), null, 2)
    } catch {}
    setForm({
      name: m.name,
      type: m.type,
      intervalMinutes: String(m.intervalMinutes),
      targetId: m.targetId ?? "",
      config,
      isActive: m.isActive,
      isPublic: m.isPublic ?? false,
    })
    setError("")
    setOpen(true)
  }

  async function submit() {
    setBusy(true)
    setError("")
    try {
      let config: unknown
      try {
        config = JSON.parse(form.config || "{}")
      } catch {
        throw new Error("检查配置需要有效的 JSON")
      }
      const body = {
        name: form.name,
        type: form.type,
        config,
        intervalMinutes: Number(form.intervalMinutes),
        targetType: form.targetId ? "endpoint" : null,
        targetId: form.targetId || null,
        isActive: form.isActive,
        isPublic: form.isPublic,
      }
      const updated = await fetchMonitoring<Monitor>(
        editing ? `/api/monitors/${editing.id}` : "/api/monitors",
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

  function remove(m: Monitor) {
    if (!window.confirm(`删除健康检查「${m.name}」？检查记录与故障记录一并删除，之后不再通知，无法恢复`)) return
    return perform(async () => {
      await fetchMonitoring(`/api/monitors/${m.id}`, { method: "DELETE" }, "删除失败")
      setList((prev) => prev.filter((row) => row.id !== m.id))
      toast({ title: "已删除" })
    }, "删除失败")
  }

  function togglePause(m: Monitor) {
    return perform(async () => {
      const updated = await fetchMonitoring<Monitor>(`/api/monitors/${m.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isActive: !m.isActive }),
      }, "状态更新失败")
      setList((prev) => prev.map((row) => row.id === updated.id ? updated : row))
      toast({ title: updated.isActive ? "已恢复" : "已暂停" })
    }, "状态更新失败")
  }

  function runNow(m: Monitor) {
    toast({ title: "检查中…" })
    return perform(async () => {
      const result = await fetchMonitoring<CheckResult>(`/api/monitors/${m.id}/run`, { method: "POST" }, "检查失败")
      toast({ title: result.ok ? "检查通过" : "检查失败", variant: result.ok ? "default" : "destructive" })
    }, "检查失败")
  }

  return (
    <div>
      <PageToolbar
        className="flex-row items-center justify-between"
        start={
          <Link
            href="/monitors/heartbeats"
            className="self-start text-sm text-kumo-link hover:underline"
          >
            心跳监控 →
          </Link>
        }
        actions={
          <>
            <ToolbarSecondaryButton asChild>
              <a href="/status" target="_blank" rel="noopener noreferrer">
                状态页
              </a>
            </ToolbarSecondaryButton>
            <ToolbarButton onClick={openCreate}>新建</ToolbarButton>
          </>
        }
      />

      {list.length === 0 ? (
        <EmptyScreen headline="暂无健康检查" description="新建检查，接收服务故障和恢复通知" />
      ) : (
        <MonitoringTable columns={["类型", "间隔", "上次检查", "推送目标"]}>
          {list.map((m) => {
            const status = m.isActive ? STATUS_META[m.status] ?? STATUS_META.unknown : PAUSED_META
            const checked = monitoringTime(m.lastCheckAt, timezone, now, "未检查")
            const target = endpoints.find((endpoint) => endpoint.id === m.targetId)?.name
            return (
              <MonitoringRow
                key={m.id}
                name={m.name}
                status={<RowStatusDot {...status} detail={`上次检查：${checked} · ${m.isPublic ? "公开" : "私有"}`} />}
                details={[TYPE_LABELS[m.type] ?? "未知类型", `${m.intervalMinutes} 分钟`, checked, target ?? "不推送"]}
                actions={<RowActions disabled={pending} actions={[
                  { label: pauseToggleLabel(!m.isActive), onSelect: () => togglePause(m) },
                  { label: "检查", onSelect: () => runNow(m) },
                  { label: "编辑", onSelect: () => openEdit(m) },
                  { label: "删除", onSelect: () => remove(m), danger: true },
                ]} />}
              />
            )
          })}
        </MonitoringTable>
      )}

      <Dialog open={open} onOpenChange={(next) => !busy && setOpen(next)}>
        <DialogContent className="sm:max-w-[560px]">
          <DialogHeader>
            <DialogTitle>{editing ? "编辑检查" : "新建检查"}</DialogTitle>
            <DialogDescription className="sr-only">设置检查方式和通知</DialogDescription>
          </DialogHeader>
          <form className="grid gap-4" onSubmit={(event) => {
            event.preventDefault()
            if (!busy) void submit()
          }}>
            <div className="grid gap-3 py-2">
              <MonitoringField id="monitor-name" label="名称">
                <Input id="monitor-name" required maxLength={100} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="官网首页" />
              </MonitoringField>
              <MonitoringField id="monitor-type" label="类型" hint="网站、端口、域名记录或最多 5 步的 API 检查">
                <Select
                  value={form.type}
                  onValueChange={(v) => setForm({ ...form, type: v, config: CONFIG_PLACEHOLDER[v] ?? form.config })}
                >
                  <SelectTrigger id="monitor-type"><SelectValue /></SelectTrigger>
                  <MonitoringSelectContent>
                    <SelectItem value="http">网站</SelectItem>
                    <SelectItem value="tcp">TCP 端口</SelectItem>
                    <SelectItem value="dns">DNS 记录</SelectItem>
                    <SelectItem value="api">多步 API</SelectItem>
                  </MonitoringSelectContent>
                </Select>
              </MonitoringField>
              <MonitoringField id="monitor-config" label="检查配置" hint="按所选类型填写 JSON 配置，可从预填示例开始">
                <Textarea id="monitor-config"
                  rows={8}
                  className="font-mono text-xs"
                  value={form.config}
                  onChange={(e) => setForm({ ...form, config: e.target.value })}
                />
              </MonitoringField>
              <MonitoringField id="monitor-interval" label="检查间隔" hint="首次失败后隔 1 分钟复查，确认故障和恢复时各通知一次">
                <Select value={form.intervalMinutes} onValueChange={(v) => setForm({ ...form, intervalMinutes: v })}>
                  <SelectTrigger id="monitor-interval"><SelectValue /></SelectTrigger>
                  <MonitoringSelectContent>
                    {[1, 5, 15, 30, 60].map((n) => (
                      <SelectItem key={n} value={String(n)}>{n} 分钟</SelectItem>
                    ))}
                  </MonitoringSelectContent>
                </Select>
              </MonitoringField>
              <MonitoringField id="monitor-target" label="推送目标">
                <Select value={form.targetId || "none"} onValueChange={(v) => setForm({ ...form, targetId: v === "none" ? "" : v })}>
                  <SelectTrigger id="monitor-target"><SelectValue placeholder="不推送" /></SelectTrigger>
                  <MonitoringSelectContent>
                    <SelectItem value="none">不推送</SelectItem>
                    {endpoints.map((t) => (
                      <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>
                    ))}
                  </MonitoringSelectContent>
                </Select>
              </MonitoringField>
              <div className="flex items-center justify-between gap-3">
                <Label htmlFor="monitor-public">公开状态</Label>
                <Switch
                  id="monitor-public"
                  checked={form.isPublic}
                  onCheckedChange={(v) => setForm({ ...form, isPublic: v })}
                />
              </div>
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
