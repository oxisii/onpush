"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { Button } from "@/components/ui/button"
import { PageToolbar, ToolbarButton } from "@/components/shell/page-toolbar"
import { Input } from "@/components/ui/input"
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
import { RowActions } from "@/components/shell/row-actions"
import { RowMeta } from "@/components/shell/row-meta"
import { RowTitle } from "@/components/shell/row-title"
import { pauseToggleLabel } from "@/lib/pause-toggle"
import { formatDate } from "@/lib/utils"
import type { Heartbeat } from "@/lib/db/schema/monitors"
import { EmptyPanel } from "@/components/shell/empty-screen"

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
}: {
  initial: Heartbeat[]
  endpoints: Target[]
}) {
  const router = useRouter()
  const [list, setList] = useState<Heartbeat[]>(initial)
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState<Heartbeat | null>(null)
  const [form, setForm] = useState<FormState>(emptyForm)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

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
      const body = {
        name: form.name,
        cron: form.cron,
        targetType: form.targetId ? "endpoint" : null,
        targetId: form.targetId || null,
      }
      const res = await fetch(
        editing ? `/api/monitors/heartbeats/${editing.id}` : "/api/monitors/heartbeats",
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
      setList(await fetch("/api/monitors/heartbeats").then((r) => r.json() as Promise<any>))
    } catch (e) {
      setError(e instanceof Error ? e.message : "保存失败")
    } finally {
      setBusy(false)
    }
  }

  async function remove(h: Heartbeat) {
    if (!window.confirm(`确认删除心跳「${h.name}」？`)) return
    await fetch(`/api/monitors/heartbeats/${h.id}`, { method: "DELETE" })
    router.refresh()
    setList((prev) => prev.filter((x) => x.id !== h.id))
  }

  async function togglePause(h: Heartbeat) {
    await fetch(`/api/monitors/heartbeats/${h.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isActive: !h.isActive }),
    })
    router.refresh()
    setList(await fetch("/api/monitors/heartbeats").then((r) => r.json() as Promise<any>))
  }

  return (
    <div>
      <PageToolbar
        actions={<ToolbarButton onClick={openCreate}>新建</ToolbarButton>}
      />
      {list.length === 0 ? (
        <EmptyPanel text="还没有心跳监控" />
      ) : (
        <TablePanel minWidthClass="lg:min-w-[840px]" tableClassName="table-fixed">
          <TableHeader>
            <TableRow>
              <TableHead>名称</TableHead>
              <TableHead className="hidden lg:table-cell lg:w-[104px]">cron</TableHead>
              <TableHead className="hidden lg:table-cell lg:w-[128px]">下次到期</TableHead>
              <TableHead className="hidden lg:table-cell lg:w-[128px]">上次打卡</TableHead>
              <TableHead className="hidden lg:table-cell lg:w-[128px]">打卡地址</TableHead>
              <TableHead className="w-[64px] text-right">操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {list.map((h) => (
              <TableRow key={h.id}>
                <TableCell className="font-medium text-foreground">
                  <RowTitle
                    name={h.name}
                    badge={
                      h.isActive ? undefined : (
                        <span className="kumo-badge kumo-badge-neutral">已暂停</span>
                      )
                    }
                  />
                  <RowMeta>
                    <span className="font-mono">{h.cron}</span>
                    <span>{formatDate(h.nextDueAt)}</span>
                    <span>{h.lastPingAt ? formatDate(h.lastPingAt) : "从未打卡"}</span>
                    <span className="min-w-0 truncate font-mono">/hb/{h.id}</span>
                  </RowMeta>
                </TableCell>
                <TableCell className="hidden whitespace-nowrap font-mono text-xs text-muted-foreground lg:table-cell">{h.cron}</TableCell>
                <TableCell className="hidden whitespace-nowrap text-muted-foreground lg:table-cell">{formatDate(h.nextDueAt)}</TableCell>
                <TableCell className="hidden whitespace-nowrap text-muted-foreground lg:table-cell">
                  {h.lastPingAt ? formatDate(h.lastPingAt) : "从未打卡"}
                </TableCell>
                <TableCell className="hidden whitespace-nowrap font-mono text-xs text-muted-foreground lg:table-cell">/hb/{h.id}</TableCell>
                <TableCell className="text-right">
                  <RowActions
                    actions={[
                      { label: pauseToggleLabel(!h.isActive), onSelect: () => togglePause(h) },
                      { label: "编辑", onSelect: () => openEdit(h) },
                      { label: "删除", onSelect: () => remove(h), danger: true },
                    ]}
                  />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </TablePanel>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-[480px]">
          <DialogHeader>
            <DialogTitle>{editing ? "编辑心跳" : "新建心跳"}</DialogTitle>
            <DialogDescription>
              到点未收到 GET /hb/:id 打卡即推送一次（挂着期间不重复推）
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 py-2">
            <div className="grid gap-1.5">
              <Label>名称</Label>
              <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="每小时备份" />
            </div>
            <div className="grid gap-1.5">
              <Label>cron 表达式（分 时 日 月 周）</Label>
              <Input
                className="font-mono text-xs"
                value={form.cron}
                onChange={(e) => setForm({ ...form, cron: e.target.value })}
                placeholder="*/5 * * * *"
              />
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
