"use client"

import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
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
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Checkbox } from "@/components/ui/checkbox"
import { formatDate } from "@/lib/utils"
import {
  RSSHUB_SOURCE_CATEGORIES,
  joinSourceFields,
  rsshubSourceDef,
  rsshubSourcesOfCategory,
  type RsshubSourceCategory,
} from "@/lib/following/rsshub-sources"
import {
  FOLLOWING_DEFAULT_CHECK_INTERVAL_MINUTES,
  FOLLOWING_MIN_CHECK_INTERVAL_MINUTES,
  FOLLOWING_MAX_CHECK_INTERVAL_MINUTES,
  type RssHubTarget,
  type FollowingWithChannels,
} from "@/lib/db/schema/followings"
import {
  FOLLOWING_INTERVAL_PRESET_MINUTES,
  checkIntervalError,
  formatCheckInterval,
} from "@/lib/following/interval"
import { channelTypeLabel } from "./following-table"
import {
  CATEGORY_FORM_PREFIX,
  createFollowingSeed,
  defaultFieldValues,
  followingFormFromRow,
  formTypeValue,
  isRsshubFormType,
  type FollowingFormState,
} from "./following-form-values"

export interface ChannelOption {
  id: string
  name: string
  type: string
}

export type FollowingDialogState =
  | { kind: "closed" }
  | { kind: "create" }
  | { kind: "edit"; following: FollowingWithChannels }

const CUSTOM_INTERVAL_VALUE = "custom"

const SOURCE_PLACEHOLDER: Record<string, string> = {
  github: "vercel/next.js 或 https://github.com/vercel/next.js",
  rss: "https://example.com/feed.xml 或站点首页（自动发现订阅地址）",
  telegram: "@durov 或 durov",
  youtube: "@handle、用户名、UC 开头的频道 ID 或频道链接",
}

function LatestItem({ f }: { f: FollowingWithChannels }) {
  const item = f.latestItem ?? null
  if (!item || (!item.title && !item.url)) {
    return <p className="text-sm text-muted-foreground">暂无条目</p>
  }
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm">
      {item.url ? (
        <a
          className="truncate text-kumo-link hover:underline"
          href={item.url}
          target="_blank"
          rel="noopener noreferrer"
        >
          {item.title || item.url}
        </a>
      ) : (
        <span className="truncate">{item.title}</span>
      )}
      {item.publishedAt ? (
        <span className="text-xs text-muted-foreground">{formatDate(item.publishedAt)}</span>
      ) : null}
    </div>
  )
}

export function FollowingFormDialog({
  state,
  channels,
  rsshubConfigured,
  onClose,
  onSaved,
}: {
  state: FollowingDialogState
  channels: ChannelOption[]
  rsshubConfigured: boolean
  onClose: () => void
  onSaved: () => Promise<void>
}) {
  const editing = state.kind === "edit" ? state.following : null
  const seed = editing ? followingFormFromRow(editing) : createFollowingSeed()
  const [form, setForm] = useState<FollowingFormState>(seed.form)
  const [category, setCategory] = useState<RsshubSourceCategory | "">(seed.category)
  const [fieldValues, setFieldValues] = useState<string[]>(seed.fieldValues)
  const nameSeed = seed.nameSeed
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [intervalCustom, setIntervalCustom] = useState(
    !(FOLLOWING_INTERVAL_PRESET_MINUTES as readonly number[]).includes(seed.form.checkIntervalMinutes),
  )

  function toggleChannel(id: string, checked: boolean) {
    setForm((prev) => ({
      ...prev,
      channelIds: checked ? [...prev.channelIds, id] : prev.channelIds.filter((x) => x !== id),
    }))
  }

  function requestBody() {
    const isRsshub = isRsshubFormType(form.type)
    const def = isRsshub ? rsshubSourceDef(form.type as RssHubTarget) : undefined
    return {
      type: isRsshub ? "rsshub" : form.type,
      rsshubTarget: isRsshub ? form.type : undefined,
      source: def ? joinSourceFields(def, fieldValues) : form.source,
      channelIds: form.channelIds,
      notify: form.notify,
      includePrerelease: form.type === "github" ? form.includePrerelease : false,
      checkIntervalMinutes: form.checkIntervalMinutes,
    }
  }

  function selectInterval(value: string) {
    if (value === CUSTOM_INTERVAL_VALUE) {
      setIntervalCustom(true)
      return
    }
    setIntervalCustom(false)
    setForm({ ...form, checkIntervalMinutes: Number(value) })
  }

  function setCustomInterval(raw: string) {
    const parsed = Number(raw)
    setIntervalCustom(true)
    setForm({
      ...form,
      checkIntervalMinutes: Number.isFinite(parsed) ? Math.trunc(parsed) : 0,
    })
  }

  function selectFormType(value: string) {
    if (value.startsWith(CATEGORY_FORM_PREFIX)) {
      const cat = value.slice(CATEGORY_FORM_PREFIX.length) as RsshubSourceCategory
      const first = rsshubSourcesOfCategory(cat)[0]
      setCategory(cat)
      setForm({ ...form, type: first.target, source: "", includePrerelease: false })
      setFieldValues(defaultFieldValues(first.target))
    } else {
      setCategory("")
      setFieldValues([])
      setForm({ ...form, type: value, source: "", includePrerelease: false })
    }
  }

  function selectSource(target: string) {
    setForm({ ...form, type: target, source: "", includePrerelease: false })
    setFieldValues(defaultFieldValues(target as RssHubTarget))
  }

  function setFieldValue(index: number, value: string) {
    setFieldValues((prev) => prev.map((v, i) => (i === index ? value : v)))
  }

  async function submit() {
    const intervalError = checkIntervalError(form.checkIntervalMinutes)
    if (intervalError) {
      setError(`刷新频率无效：${intervalError}`)
      return
    }
    setBusy(true)
    setError("")
    try {
      if (editing) {
        const res = await fetch(`/api/followings/${editing.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            // 名字没改过就不提交：展示层与库里的原始存值各归各的
            ...(form.name.trim() && form.name.trim() !== nameSeed
              ? { name: form.name.trim() }
              : {}),
            ...requestBody(),
          }),
        })
        if (!res.ok) {
          const data = (await res.json().catch(() => ({}))) as any
          throw new Error(data.error || "保存失败")
        }
      } else {
        const res = await fetch("/api/followings", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: form.name.trim() || undefined, ...requestBody() }),
        })
        if (!res.ok) {
          const data = (await res.json().catch(() => ({}))) as any
          throw new Error(data.error || "创建失败")
        }
      }
      onClose()
      await onSaved()
    } catch (e) {
      setError(e instanceof Error ? e.message : "保存失败")
    } finally {
      setBusy(false)
    }
  }

  const activeSourceDef = isRsshubFormType(form.type) ? rsshubSourceDef(form.type as RssHubTarget) : undefined
  const sourceFilled = activeSourceDef
    ? activeSourceDef.fields.every((f, i) => !f.required || (fieldValues[i] ?? "").trim() !== "")
    : !!form.source
  const canSubmit =
    !busy && form.channelIds.length > 0 && sourceFilled && checkIntervalError(form.checkIntervalMinutes) === null

  return (
    <Dialog open={state.kind !== "closed"} onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent className="sm:max-w-[520px]">
        <DialogHeader>
          <DialogTitle>{editing ? "追踪设置" : "新建追踪"}</DialogTitle>
          <DialogDescription>
            {editing
              ? "修改名称、源与推送设置；改源后会重新记录现状（只记不推），之后只推新内容"
              : "创建时只记录现状不推送，之后有新内容才推送"}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 py-2">
          <div className="grid gap-1.5">
            <Label htmlFor="following-name">名称</Label>
            <Input
              id="following-name"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder={editing ? form.name : "留空自动取源名称"}
            />
          </div>
          <div className="grid gap-1.5">
            <Label>类型</Label>
            <Select value={formTypeValue(form.type)} onValueChange={selectFormType}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="github">GitHub 新版本</SelectItem>
                <SelectItem value="rss">RSS/Atom 订阅</SelectItem>
                <SelectItem value="telegram" disabled={!rsshubConfigured}>Telegram 频道</SelectItem>
                <SelectItem value="youtube" disabled={!rsshubConfigured}>YouTube 频道</SelectItem>
                {RSSHUB_SOURCE_CATEGORIES.map((c) => (
                  <SelectItem key={c.key} value={`${CATEGORY_FORM_PREFIX}${c.key}`} disabled={!rsshubConfigured}>
                    {c.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {!rsshubConfigured ? (
              <p className="text-xs text-muted-foreground">
                未配置 RSSHub 实例，RSSHub 类目标不可选；请在 GitHub 仓库机密里添加 RSSHUB_BASE_URL（可选 RSSHUB_ACCESS_KEY）并部署
              </p>
            ) : null}
          </div>
          {category ? (
            <div className="grid gap-1.5">
              <Label>来源</Label>
              <Select value={form.type} onValueChange={selectSource} disabled={!rsshubConfigured}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {rsshubSourcesOfCategory(category).map((s) => (
                    <SelectItem key={s.target} value={s.target}>
                      {s.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ) : null}
          {activeSourceDef ? (
            activeSourceDef.fields.map((field, i) => (
              <div className="grid gap-1.5" key={field.key}>
                <Label>
                  {field.label}
                  {field.required ? <span className="text-kumo-text-danger ml-1">*</span> : null}
                </Label>
                {field.options ? (
                  <Select value={fieldValues[i] ?? ""} onValueChange={(v) => setFieldValue(i, v)}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {field.options.map((o) => (
                        <SelectItem key={o.value} value={o.value}>
                          {o.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : (
                  <Input
                    value={fieldValues[i] ?? ""}
                    onChange={(e) => setFieldValue(i, e.target.value)}
                    placeholder={field.placeholder}
                  />
                )}
              </div>
            ))
          ) : (
            <div className="grid gap-1.5">
              <Label>{isRsshubFormType(form.type) ? "名字或 ID" : "源地址"}</Label>
              <Input
                value={form.source}
                onChange={(e) => setForm({ ...form, source: e.target.value })}
                placeholder={SOURCE_PLACEHOLDER[form.type]}
              />
            </div>
          )}
          <div className="grid gap-1.5">
            <Label>
              推送通道
              <span className="text-kumo-text-danger ml-1">*</span>
            </Label>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {channels.map((c) => (
                <label
                  key={c.id}
                  className="flex cursor-pointer items-center gap-2 rounded-md border border-kumo-hairline px-3 py-2"
                >
                  <Checkbox
                    checked={form.channelIds.includes(c.id)}
                    onCheckedChange={(checked) => toggleChannel(c.id, checked === true)}
                  />
                  <span className="min-w-0 truncate text-sm">{c.name}</span>
                  <span className="ml-auto shrink-0 text-xs text-muted-foreground">
                    {channelTypeLabel(c.type)}
                  </span>
                </label>
              ))}
            </div>
            {channels.length === 0 ? (
              <p className="text-xs text-muted-foreground">还没有通知通道，请先在「通道」页创建</p>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center gap-6">
            <div className="flex items-center gap-2">
              <Switch
                id="following-notify"
                checked={form.notify}
                onCheckedChange={(v) => setForm({ ...form, notify: v })}
              />
              <Label htmlFor="following-notify">推送</Label>
            </div>
            {form.type === "github" ? (
              <div className="flex items-center gap-2">
                <Switch
                  id="following-prerelease"
                  checked={form.includePrerelease}
                  onCheckedChange={(v) => setForm({ ...form, includePrerelease: v })}
                />
                <Label htmlFor="following-prerelease">含预发布</Label>
              </div>
            ) : null}
          </div>
          <div className="grid gap-1.5">
            <Label>刷新频率</Label>
            <div className="flex items-center gap-2">
              <Select
                value={intervalCustom ? CUSTOM_INTERVAL_VALUE : String(form.checkIntervalMinutes)}
                onValueChange={selectInterval}
              >
                <SelectTrigger className="w-[160px]"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {FOLLOWING_INTERVAL_PRESET_MINUTES.map((m) => (
                    <SelectItem key={m} value={String(m)}>
                      {formatCheckInterval(m)}
                    </SelectItem>
                  ))}
                  <SelectItem value={CUSTOM_INTERVAL_VALUE}>自定义</SelectItem>
                </SelectContent>
              </Select>
              {intervalCustom ? (
                <>
                  <Input
                    type="number"
                    min={FOLLOWING_MIN_CHECK_INTERVAL_MINUTES}
                    max={FOLLOWING_MAX_CHECK_INTERVAL_MINUTES}
                    value={form.checkIntervalMinutes || ""}
                    onChange={(e) => setCustomInterval(e.target.value)}
                    placeholder={`${FOLLOWING_MIN_CHECK_INTERVAL_MINUTES}-${FOLLOWING_MAX_CHECK_INTERVAL_MINUTES}`}
                    className="w-[140px]"
                  />
                  <span className="text-xs text-muted-foreground">分钟</span>
                </>
              ) : null}
            </div>
            <p className="text-xs text-muted-foreground">
              每条独立计时，{FOLLOWING_MIN_CHECK_INTERVAL_MINUTES} 分钟到 7 天
            </p>
          </div>
          {editing ? (
            <div className="grid gap-1.5 rounded-md border border-kumo-hairline px-3 py-2">
              <Label className="text-muted-foreground">最新条目</Label>
              <LatestItem f={editing} />
            </div>
          ) : null}
          {error ? <p className="text-sm text-destructive">{error}</p> : null}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>取消</Button>
          <Button onClick={submit} disabled={!canSubmit}>
            {busy ? (editing ? "保存中…" : "创建中…") : editing ? "保存" : "创建"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
