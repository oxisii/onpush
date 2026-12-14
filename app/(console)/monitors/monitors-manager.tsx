"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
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
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from "@/components/ui/table"
import { TablePanel } from "@/components/shell/table-panel"
import { Switch } from "@/components/ui/switch"
import { RowActions } from "@/components/shell/row-actions"
import { RowMeta } from "@/components/shell/row-meta"
import { RowTitle } from "@/components/shell/row-title"
import { pauseToggleLabel } from "@/lib/pause-toggle"
import { formatDate } from "@/lib/utils"
import type { Monitor } from "@/lib/db/schema/monitors"
import { EmptyPanel } from "@/components/shell/empty-screen"

const TYPE_LABELS: Record<string, string> = {
  http: "网站",
  tcp: "TCP 端口",
  dns: "DNS 记录",
  api: "多步 API",
}

const STATUS_META: Record<string, { label: string; cls: string }> = {
  up: { label: "正常", cls: "kumo-badge kumo-badge-success" },
  down: { label: "故障", cls: "kumo-badge" },
  pending: { label: "复查中", cls: "kumo-badge kumo-badge-neutral" },
  unknown: { label: "未知", cls: "kumo-badge kumo-badge-neutral" },
}

const PAUSED_META = { label: "已暂停", cls: "kumo-badge kumo-badge-neutral" }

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
}: {
  initialMonitors: Monitor[]
  endpoints: Target[]
}) {
  const router = useRouter()
  const [list, setList] = useState<Monitor[]>(initialMonitors)
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState<Monitor | null>(null)
  const [form, setForm] = useState<FormState>(emptyForm)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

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
      let config: any
      try {
        config = JSON.parse(form.config || "{}")
      } catch {
        throw new Error("config 不是合法 JSON")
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
      const res = await fetch(
        editing ? `/api/monitors/${editing.id}` : "/api/monitors",
        {
          method: editing ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
      )
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as any
        throw new Error(data.error || "保存失败")
      }
      setOpen(false)
      router.refresh()
      const fresh = await fetch("/api/monitors").then((r) => r.json() as Promise<any>)
      setList(fresh)
    } catch (e) {
      setError(e instanceof Error ? e.message : "保存失败")
    } finally {
      setBusy(false)
    }
  }

  async function remove(m: Monitor) {
    if (!window.confirm(`确认删除监控「${m.name}」？`)) return
    await fetch(`/api/monitors/${m.id}`, { method: "DELETE" })
    router.refresh()
    setList((prev) => prev.filter((x) => x.id !== m.id))
  }

  async function runNow(m: Monitor) {
    await fetch(`/api/monitors/${m.id}/run`, { method: "POST" })
    router.refresh()
    const fresh = await fetch("/api/monitors").then((r) => r.json() as Promise<any>)
    setList(fresh)
  }

  async function togglePause(m: Monitor) {
    await fetch(`/api/monitors/${m.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isActive: !m.isActive }),
    })
    router.refresh()
    const fresh = await fetch("/api/monitors").then((r) => r.json() as Promise<any>)
    setList(fresh)
  }

  return (
    <div>
      <PageToolbar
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
                公开状态页
              </a>
            </ToolbarSecondaryButton>
            <ToolbarButton onClick={openCreate}>新建</ToolbarButton>
          </>
        }
      />

      {list.length === 0 ? (
        <EmptyPanel text="还没有监控，点击右上角新建一个" />
      ) : (
        <TablePanel minWidthClass="lg:min-w-[920px]" tableClassName="table-fixed">
          <TableHeader>
            <TableRow>
              <TableHead>名称</TableHead>
              <TableHead className="hidden lg:table-cell lg:w-[88px]">类型</TableHead>
              <TableHead className="hidden lg:table-cell lg:w-[80px]">间隔</TableHead>
              <TableHead className="hidden lg:table-cell lg:w-[88px]">状态</TableHead>
              <TableHead className="hidden lg:table-cell lg:w-[128px]">上次检查</TableHead>
              <TableHead className="hidden lg:table-cell lg:w-[152px]">推送目标</TableHead>
              <TableHead className="w-[64px] text-right">操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {list.map((m) => {
              const meta = STATUS_META[m.status] ?? STATUS_META.unknown
              const rowMeta = m.isActive ? meta : PAUSED_META
              return (
                <TableRow key={m.id}>
                  <TableCell className="font-medium text-foreground">
                    <RowTitle
                      name={m.name}
                      badge={<span className={`${rowMeta.cls} lg:hidden`}>{rowMeta.label}</span>}
                    />
                    <RowMeta>
                      <span>{TYPE_LABELS[m.type] ?? m.type}</span>
                      <span>{m.intervalMinutes} 分钟</span>
                      <span>{m.lastCheckAt ? formatDate(m.lastCheckAt) : "未检查"}</span>
                      <span className="min-w-0 truncate">
                        {m.targetType ? "推送接口" : "不推送"}
                        {m.targetId ? ` ${m.targetId.slice(0, 8)}…` : ""}
                      </span>
                      <span>{m.isPublic ? "状态页公开" : "状态页私有"}</span>
                    </RowMeta>
                  </TableCell>
                  <TableCell className="hidden text-muted-foreground lg:table-cell">{TYPE_LABELS[m.type] ?? m.type}</TableCell>
                  <TableCell className="hidden whitespace-nowrap text-muted-foreground lg:table-cell">{m.intervalMinutes} 分钟</TableCell>
                  <TableCell className="hidden lg:table-cell"><span className={rowMeta.cls}>{rowMeta.label}</span></TableCell>
                  <TableCell className="hidden whitespace-nowrap text-muted-foreground lg:table-cell">
                    {m.lastCheckAt ? formatDate(m.lastCheckAt) : "—"}
                  </TableCell>
                  <TableCell className="hidden text-muted-foreground lg:table-cell">
                    {m.targetType ? "推送接口" : "不推送"}
                    {m.targetId ? ` ${m.targetId.slice(0, 8)}…` : ""}
                  </TableCell>
                  <TableCell className="text-right">
                    <RowActions
                      actions={[
                        { label: pauseToggleLabel(!m.isActive), onSelect: () => togglePause(m) },
                        { label: "检查", onSelect: () => runNow(m) },
                        { label: "编辑", onSelect: () => openEdit(m) },
                        { label: "删除", onSelect: () => remove(m), danger: true },
                      ]}
                    />
                  </TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </TablePanel>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-[560px]">
          <DialogHeader>
            <DialogTitle>{editing ? "编辑监控" : "新建监控"}</DialogTitle>
            <DialogDescription>
              首次失败会延迟 1 分钟复查，确认故障后只推送一次；恢复时再推送一次并带故障时长
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 py-2">
            <div className="grid gap-1.5">
              <Label>名称</Label>
              <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="官网首页" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="grid gap-1.5">
                <Label>类型</Label>
                <Select
                  value={form.type}
                  onValueChange={(v) => setForm({ ...form, type: v, config: CONFIG_PLACEHOLDER[v] ?? form.config })}
                >
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="http">网站（状态码/关键字/耗时）</SelectItem>
                    <SelectItem value="tcp">TCP 端口</SelectItem>
                    <SelectItem value="dns">DNS 记录</SelectItem>
                    <SelectItem value="api">多步 API（最多 5 步）</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="grid gap-1.5">
                <Label>巡检间隔</Label>
                <Select value={form.intervalMinutes} onValueChange={(v) => setForm({ ...form, intervalMinutes: v })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {[1, 5, 15, 30, 60].map((n) => (
                      <SelectItem key={n} value={String(n)}>{n} 分钟</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="grid gap-1.5">
              <Label>推送目标</Label>
              <Select value={form.targetId || "none"} onValueChange={(v) => setForm({ ...form, targetId: v === "none" ? "" : v })}>
                <SelectTrigger><SelectValue placeholder="不推送" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">不推送</SelectItem>
                  {endpoints.map((t) => (
                    <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex items-center justify-between gap-3">
              <Label>状态页公开</Label>
              <Switch
                checked={form.isPublic}
                onCheckedChange={(v) => setForm({ ...form, isPublic: v })}
              />
            </div>
            <div className="grid gap-1.5">
              <Label>配置（JSON）</Label>
              <Textarea
                rows={8}
                className="font-mono text-xs"
                value={form.config}
                onChange={(e) => setForm({ ...form, config: e.target.value })}
              />
            </div>
            {error ? <p className="text-sm text-destructive">{error}</p> : null}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>取消</Button>
            <Button onClick={submit} disabled={busy}>{busy ? "保存中…" : "保存"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
