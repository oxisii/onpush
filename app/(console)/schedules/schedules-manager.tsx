"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { Button } from "@/components/ui/button"
import { PageToolbar, ToolbarButton } from "@/components/shell/page-toolbar"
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
import { RowActions } from "@/components/shell/row-actions"
import { RowMeta } from "@/components/shell/row-meta"
import { RowTitle } from "@/components/shell/row-title"
import { RowStatusDot, type RowStatusTone } from "@/components/shell/row-status-dot"
import { formatDate } from "@/lib/utils"
import { pauseToggleLabel } from "@/lib/pause-toggle"
import { useAppTimezone } from "@/components/providers/timezone-provider"
import { formatWallInput, zonedDateTimeToUtc } from "@/lib/timezone"
import type { ScheduledPush } from "@/lib/db/schema/schedules"
import { EmptyPanel } from "@/components/shell/empty-screen"
import { errorText, readApiError, useSaveFeedback } from "@/components/shell/save-toast"

interface Target {
  id: string
  name: string
}

interface FormState {
  title: string
  content: string
  targetId: string
  fireAt: string
  repeat: string
}

function defaultFireAt(timezone: string) {
  return formatWallInput(timezone, new Date(Date.now() + 60_000))
}

const emptyForm: FormState = {
  title: "",
  content: "",
  targetId: "",
  fireAt: "",
  repeat: "none",
}

const STATUS_META: Record<string, { label: string; tone: RowStatusTone }> = {
  pending: { label: "待发送", tone: "neutral" },
  paused: { label: "已暂停", tone: "neutral" },
  sent: { label: "已发送", tone: "success" },
  cancelled: { label: "已取消", tone: "neutral" },
}

export function SchedulesManager({
  initial,
  endpoints,
}: {
  initial: ScheduledPush[]
  endpoints: Target[]
}) {
  const router = useRouter()
  const feedback = useSaveFeedback()
  const timezone = useAppTimezone()
  const [list, setList] = useState<ScheduledPush[]>(initial)
  const [open, setOpen] = useState(false)
  const [form, setForm] = useState<FormState>({ ...emptyForm, fireAt: defaultFireAt(timezone) })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

  async function submit() {
    setBusy(true)
    setError("")
    try {
      if (!form.targetId) throw new Error("请选择推送目标")
      const fireAt = zonedDateTimeToUtc(timezone, form.fireAt)
      if (!fireAt) throw new Error("触发时间格式非法")
      const res = await fetch("/api/schedules", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: form.title,
          content: form.content,
          targetType: "endpoint",
          targetId: form.targetId,
          fireAt: fireAt.toISOString(),
          repeat: form.repeat,
        }),
      })
      if (!res.ok) throw new Error(await readApiError(res, "创建失败"))
      setOpen(false)
      setForm({ ...emptyForm, fireAt: defaultFireAt(timezone) })
      router.refresh()
      setList(await fetch("/api/schedules").then((r) => r.json() as Promise<any>))
      feedback.saved("定时推送已创建")
    } catch (e) {
      const message = errorText(e, "创建失败")
      setError(message)
      feedback.failed("创建失败", message)
    } finally {
      setBusy(false)
    }
  }

  async function patch(s: ScheduledPush, action: string, done: string) {
    try {
      const res = await fetch(`/api/schedules/${s.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      })
      if (!res.ok) throw new Error(await readApiError(res, "保存失败"))
      router.refresh()
      setList(await fetch("/api/schedules").then((r) => r.json() as Promise<any>))
      feedback.saved(done)
    } catch (e) {
      feedback.failed("保存失败", errorText(e, "请稍后重试"))
    }
  }

  function cancel(s: ScheduledPush) {
    return patch(s, "cancel", "已取消")
  }

  function togglePause(s: ScheduledPush) {
    return patch(s, s.status === "paused" ? "resume" : "pause", s.status === "paused" ? "已恢复" : "已暂停")
  }

  async function remove(s: ScheduledPush) {
    if (!window.confirm(`删除定时推送「${s.title || s.content.slice(0, 20)}」？尚未发送的推送不会再发送，无法恢复`)) return
    try {
      const res = await fetch(`/api/schedules/${s.id}`, { method: "DELETE" })
      if (!res.ok) throw new Error(await readApiError(res, "删除失败"))
      router.refresh()
      setList((prev) => prev.filter((x) => x.id !== s.id))
      feedback.saved("已删除")
    } catch (e) {
      feedback.failed("删除失败", errorText(e, "未删除，请稍后重试"))
    }
  }

  return (
    <div>
      <PageToolbar
        actions={
          <ToolbarButton
            onClick={() => { setForm({ ...emptyForm, fireAt: defaultFireAt(timezone) }); setError(""); setOpen(true) }}
          >
            新建
          </ToolbarButton>
        }
      />
      {list.length === 0 ? (
        <EmptyPanel text="还没有定时推送，点击右上角新建一个" />
      ) : (
        <TablePanel minWidthClass="lg:min-w-[712px]" tableClassName="table-fixed">
          <TableHeader>
            <TableRow>
              <TableHead>标题</TableHead>
              <TableHead className="hidden lg:table-cell lg:w-[240px]">内容</TableHead>
              <TableHead className="hidden lg:table-cell lg:w-[128px]">触发时间</TableHead>
              <TableHead className="hidden lg:table-cell lg:w-[64px]">重复</TableHead>
              <TableHead className="w-[64px] text-right">操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {list.map((s) => {
              const meta = STATUS_META[s.status] ?? STATUS_META.pending
              return (
                <TableRow key={s.id}>
                  <TableCell className="font-medium text-foreground">
                    <RowTitle
                      name={s.title || "（无标题）"}
                      leading={<RowStatusDot {...meta} detail={`触发时间：${formatDate(s.fireAt)}`} />}
                    />
                    <RowMeta>
                      <span>{formatDate(s.fireAt)}</span>
                      <span>{s.repeat === "daily" ? "每天" : "一次"}</span>
                      <span className="min-w-0 truncate">{s.content}</span>
                    </RowMeta>
                  </TableCell>
                  <TableCell className="hidden max-w-[280px] truncate text-muted-foreground lg:table-cell">{s.content}</TableCell>
                  <TableCell className="hidden whitespace-nowrap text-muted-foreground lg:table-cell">{formatDate(s.fireAt)}</TableCell>
                  <TableCell className="hidden text-muted-foreground lg:table-cell">{s.repeat === "daily" ? "每天" : "一次"}</TableCell>
                  <TableCell className="text-right">
                    <RowActions
                      actions={[
                        ...(s.status === "pending" || s.status === "paused"
                          ? [{ label: pauseToggleLabel(s.status === "paused"), onSelect: () => togglePause(s) }]
                          : []),
                        ...(s.status === "pending"
                          ? [{ label: "取消", onSelect: () => cancel(s) }]
                          : []),
                        { label: "删除", onSelect: () => remove(s), danger: true },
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
        <DialogContent className="sm:max-w-[520px]">
          <DialogHeader>
            <DialogTitle>新建定时推送</DialogTitle>
            <DialogDescription>由系统巡检触发，到点即发送</DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 py-2">
            <div className="grid gap-1.5">
              <Label>标题</Label>
              <Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="定时提醒" />
            </div>
            <div className="grid gap-1.5">
              <Label>内容</Label>
              <Textarea rows={4} value={form.content} onChange={(e) => setForm({ ...form, content: e.target.value })} placeholder="推送内容，模板里可用 ${body.title} / ${body.body}" />
            </div>
            <div className="grid gap-1.5">
              <Label>推送目标</Label>
              <Select value={form.targetId || "none"} onValueChange={(v) => setForm({ ...form, targetId: v === "none" ? "" : v })}>
                <SelectTrigger><SelectValue placeholder="选择目标" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">不选择</SelectItem>
                  {endpoints.map((t) => (
                    <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="grid gap-1.5">
                <Label>触发时间</Label>
                <Input type="datetime-local" value={form.fireAt} onChange={(e) => setForm({ ...form, fireAt: e.target.value })} />
              </div>
              <div className="grid gap-1.5">
                <Label>重复</Label>
                <Select value={form.repeat} onValueChange={(v) => setForm({ ...form, repeat: v })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">一次</SelectItem>
                    <SelectItem value="daily">每天</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            {error ? <p className="text-sm text-destructive">{error}</p> : null}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>取消</Button>
            <Button onClick={submit} disabled={busy}>{busy ? "创建中…" : "创建"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
