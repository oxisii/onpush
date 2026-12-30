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
import { RowStatusDot } from "@/components/shell/row-status-dot"
import { pauseToggleLabel } from "@/lib/pause-toggle"
import type { Integration } from "@/lib/db/schema/integrations"
import { EmptyPanel } from "@/components/shell/empty-screen"
import { errorText, readApiError, useSaveFeedback } from "@/components/shell/save-toast"

interface Target {
  id: string
  name: string
}

const PROVIDER_LABELS: Record<string, string> = {
  github: "GitHub（X-Hub-Signature-256）",
  vercel: "Vercel（Bearer token）",
  stripe: "Stripe（Stripe-Signature）",
  sentry: "Sentry（URL token 或 x-onpush-token 头）",
}

interface FormState {
  name: string
  provider: string
  targetId: string
  rule: string
}

const emptyForm: FormState = {
  name: "",
  provider: "github",
  targetId: "",
  rule: "",
}

export function IntegrationsManager({
  initial,
  endpoints,
}: {
  initial: Integration[]
  endpoints: Target[]
}) {
  const router = useRouter()
  const feedback = useSaveFeedback()
  const [list, setList] = useState<Integration[]>(initial)
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState<Integration | null>(null)
  const [form, setForm] = useState<FormState>(emptyForm)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [origin, setOrigin] = useState("")

  useState(() => {
    if (typeof window !== "undefined") setOrigin(window.location.origin)
  })

  function webhookUrl(i: Integration) {
    const base = `${origin}/api/integrations/hook/${i.provider}/${i.id}`
    return i.provider === "sentry" ? `${base}?token=${i.secret}` : base
  }

  function openCreate() {
    setEditing(null)
    setForm({ ...emptyForm })
    setError("")
    setOpen(true)
  }

  function openEdit(i: Integration) {
    setEditing(i)
    setForm({
      name: i.name,
      provider: i.provider,
      targetId: i.targetId,
      rule: i.rule ?? "",
    })
    setError("")
    setOpen(true)
  }

  async function submit() {
    setBusy(true)
    setError("")
    try {
      if (!form.targetId) throw new Error("请选择推送目标")
      const body = {
        name: form.name,
        provider: form.provider,
        targetType: "endpoint",
        targetId: form.targetId,
        rule: form.rule || null,
      }
      const res = await fetch(
        editing ? `/api/integrations/${editing.id}` : "/api/integrations",
        {
          method: editing ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
      )
      if (!res.ok) throw new Error(await readApiError(res, "保存失败"))
      setOpen(false)
      router.refresh()
      setList(await fetch("/api/integrations").then((r) => r.json() as Promise<any>))
      feedback.saved(editing ? "集成已保存" : "集成已创建")
    } catch (e) {
      const message = errorText(e, "保存失败")
      setError(message)
      feedback.failed("保存失败", message)
    } finally {
      setBusy(false)
    }
  }

  async function patch(i: Integration, body: Record<string, unknown>, done: string) {
    try {
      const res = await fetch(`/api/integrations/${i.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      })
      if (!res.ok) throw new Error(await readApiError(res, "保存失败"))
      router.refresh()
      setList(await fetch("/api/integrations").then((r) => r.json() as Promise<any>))
      feedback.saved(done)
    } catch (e) {
      feedback.failed("保存失败", errorText(e, "请稍后重试"))
    }
  }

  function rotate(i: Integration) {
    if (!window.confirm(`轮换「${i.name}」的密钥？旧密钥立即失效，第三方平台需同步更新 webhook 密钥`)) return
    return patch(i, { rotateSecret: true }, "密钥已轮换")
  }

  function togglePause(i: Integration) {
    return patch(i, { isActive: !i.isActive }, i.isActive ? "已暂停" : "已恢复")
  }

  async function remove(i: Integration) {
    if (!window.confirm(`删除集成「${i.name}」？该 webhook 地址将不再接收推送，无法恢复`)) return
    try {
      const res = await fetch(`/api/integrations/${i.id}`, { method: "DELETE" })
      if (!res.ok) throw new Error(await readApiError(res, "删除失败"))
      router.refresh()
      setList((prev) => prev.filter((x) => x.id !== i.id))
      feedback.saved("集成已删除")
    } catch (e) {
      feedback.failed("删除失败", errorText(e, "未删除，请稍后重试"))
    }
  }

  return (
    <div>
      <PageToolbar
        actions={<ToolbarButton onClick={openCreate}>新建</ToolbarButton>}
      />
      {list.length === 0 ? (
        <EmptyPanel text="还没有 Webhook 集成，点击右上角新建一个" />
      ) : (
        <TablePanel minWidthClass="lg:min-w-[828px]" tableClassName="table-fixed">
          <TableHeader>
            <TableRow>
              <TableHead>名称</TableHead>
              <TableHead className="hidden lg:table-cell lg:w-[88px]">平台</TableHead>
              <TableHead className="hidden lg:table-cell lg:w-[200px]">Webhook 地址</TableHead>
              <TableHead className="hidden lg:table-cell lg:w-[88px]">密钥</TableHead>
              <TableHead className="w-[64px] text-right">操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {list.map((i) => (
              <TableRow key={i.id}>
                <TableCell className="font-medium text-foreground">
                  <RowTitle
                    name={i.name}
                    leading={
                      <RowStatusDot label={i.isActive ? "启用" : "停用"} tone={i.isActive ? "success" : "neutral"} />
                    }
                  />
                  <RowMeta>
                    <span>{PROVIDER_LABELS[i.provider] ?? i.provider}</span>
                    <span className="min-w-0 truncate font-mono">{i.secret.slice(0, 6)}…</span>
                  </RowMeta>
                </TableCell>
                <TableCell className="hidden truncate text-muted-foreground lg:table-cell">{PROVIDER_LABELS[i.provider] ?? i.provider}</TableCell>
                <TableCell className="hidden truncate font-mono text-xs text-muted-foreground lg:table-cell" title={webhookUrl(i)}>
                  {webhookUrl(i)}
                </TableCell>
                <TableCell className="hidden font-mono text-xs text-muted-foreground lg:table-cell">
                  {i.secret.slice(0, 6)}…
                </TableCell>
                <TableCell className="text-right">
                  <RowActions
                    actions={[
                      { label: pauseToggleLabel(!i.isActive), onSelect: () => togglePause(i) },
                      { label: "复制地址", onSelect: () => navigator.clipboard.writeText(webhookUrl(i)) },
                      { label: "轮换密钥", onSelect: () => rotate(i) },
                      { label: "编辑", onSelect: () => openEdit(i) },
                      { label: "删除", onSelect: () => remove(i), danger: true },
                    ]}
                  />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </TablePanel>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-[540px]">
          <DialogHeader>
            <DialogTitle>{editing ? "编辑集成" : "新建集成"}</DialogTitle>
            <DialogDescription>
              事件会归一化成 body 推送到目标（模板占位符 ${"${body.title}"}、${"${body.body}"}、${"${body.event}"} 等），留空消息模板时按目标推送接口自身规则渲染
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 py-2">
            <div className="grid gap-1.5">
              <Label>名称</Label>
              <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="GitHub 告警" />
            </div>
            <div className="grid gap-1.5">
              <Label>平台</Label>
              <Select value={form.provider} onValueChange={(v) => setForm({ ...form, provider: v })} disabled={!!editing}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {Object.entries(PROVIDER_LABELS).map(([v, label]) => (
                    <SelectItem key={v} value={v}>{label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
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
            <div className="grid gap-1.5">
              <Label>消息模板（可选，JSON，占位符 ${"${body.xxx}"})</Label>
              <Textarea
                rows={5}
                className="font-mono text-xs"
                value={form.rule}
                onChange={(e) => setForm({ ...form, rule: e.target.value })}
                placeholder={'留空则按目标推送接口规则渲染；例如 {"text":"${body.title}\n${body.body}"}（钉钉/企微/飞书 text 模板）'}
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
