"use client"

import { useCallback, useEffect, useState } from "react"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { History } from "lucide-react"
import { EmptyPanel } from "@/components/shell/empty-screen"
import { RecordCard, RecordList } from "@/components/shell/record-list"
import { RowActions } from "@/components/shell/row-actions"
import { PageHeader } from "@/components/shell/page-header"
import { StatusBadge } from "@/components/ui/status-badge"
import { formatDate } from "@/lib/utils"
import {
  PUSH_SOURCE_TYPES,
  type PushSourceType,
} from "@/lib/db/schema/push-history"
import { sourceOwnerText } from "@/lib/push-history"
import { errorText, readApiError, useSaveFeedback } from "@/components/shell/save-toast"

const SOURCE_LABELS: Record<PushSourceType, string> = {
  endpoint: "接口",
  bark: "Bark",
  mcp: "MCP",
  following: "追踪",
  monitor: "监控",
  schedule: "定时推送",
  integration: "集成",
  channel_test: "通道测试",
  digest: "系统日报",
  weekly_report: "每周报告",
  command: "渠道指令",
}

interface ChannelResult {
  channelId: string
  channelName: string
  ok: boolean
  message: string
}

interface HistoryRow {
  id: string
  createdAt: string
  sourceType: PushSourceType
  sourceLabel: string
  sourceOwner: string | null
  title: string | null
  summary: string
  ok: boolean
  channels: ChannelResult[]
  ip: string | null
  userAgent: string | null
}

export function PushHistoryManager({
  channels,
}: {
  channels: { id: string; name: string }[]
}) {
  const feedback = useSaveFeedback()
  const [rows, setRows] = useState<HistoryRow[]>([])
  const [loading, setLoading] = useState(true)
  const [sourceType, setSourceType] = useState<string>("all")
  const [channel, setChannel] = useState<string>("all")
  const [ok, setOk] = useState<string>("all")
  const [selected, setSelected] = useState<HistoryRow | null>(null)
  const [clearOpen, setClearOpen] = useState(false)
  const [clearing, setClearing] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const params = new URLSearchParams()
      if (sourceType !== "all") params.set("sourceType", sourceType)
      if (channel !== "all") params.set("channel", channel)
      if (ok !== "all") params.set("ok", ok)
      const res = await fetch(`/api/push-history?${params.toString()}`)
      if (res.ok) setRows((await res.json()) as HistoryRow[])
    } finally {
      setLoading(false)
    }
  }, [sourceType, channel, ok])

  useEffect(() => {
    load()
  }, [load])

  async function clearAll() {
    setClearing(true)
    try {
      const res = await fetch("/api/push-history", { method: "DELETE" })
      if (!res.ok) throw new Error(await readApiError(res, "清空失败"))
      setClearOpen(false)
      setSelected(null)
      await load()
      feedback.saved("历史已清空")
    } catch (e) {
      feedback.failed("清空失败", errorText(e, "未清空，请稍后重试"))
    } finally {
      setClearing(false)
    }
  }

  return (
    <div>
      <PageHeader title="推送历史" description="每次推送的审计记录" />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Select value={sourceType} onValueChange={setSourceType}>
          <SelectTrigger className="h-9 w-[132px]">
            <SelectValue placeholder="来源" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">全部来源</SelectItem>
            {PUSH_SOURCE_TYPES.map((t) => (
              <SelectItem key={t} value={t}>
                {SOURCE_LABELS[t]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={channel} onValueChange={setChannel}>
          <SelectTrigger className="h-9 w-[132px]">
            <SelectValue placeholder="通道" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">全部通道</SelectItem>
            {channels.map((c) => (
              <SelectItem key={c.id} value={c.name}>
                {c.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={ok} onValueChange={setOk}>
          <SelectTrigger className="h-9 w-[112px]">
            <SelectValue placeholder="结果" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">全部结果</SelectItem>
            <SelectItem value="true">成功</SelectItem>
            <SelectItem value="false">失败</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <RecordList
        title="推送记录"
        icon={<History />}
        count={loading ? undefined : rows.length}
        loading={loading && rows.length === 0}
        empty={rows.length === 0 ? (
          <EmptyPanel inset text={
            sourceType === "all" && channel === "all" && ok === "all"
              ? "还没有推送历史，推送后记录会出现在这里"
              : "没有符合筛选的推送历史，调整筛选可查看其他记录"
          } />
        ) : undefined}
        actions={<RowActions label="历史操作" disabled={rows.length === 0} actions={[
          { label: "清空历史", danger: true, onSelect: () => setClearOpen(true) },
        ]} />}
      >
        {rows.map((row) => {
          const title = row.title || row.summary || "（无内容）"
          const owner = sourceOwnerText(row.sourceType, row.sourceOwner) || row.sourceLabel
          const channelNames = row.channels.map((channel) => channel.channelName).join("、") || "—"
          return (
            <RecordCard
              key={row.id}
              category={SOURCE_LABELS[row.sourceType] ?? row.sourceType}
              status={<StatusBadge tone={row.ok ? "success" : "danger"}>{row.ok ? "成功" : "失败"}</StatusBadge>}
              title={
                <button type="button" onClick={() => setSelected(row)} title={title}
                  className="block w-full truncate rounded-sm text-left hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring">
                  {title}
                </button>
              }
              value={<span title={owner}>{owner}</span>}
              detail={<span title={channelNames}>{channelNames}</span>}
              date={formatDate(row.createdAt)}
            />
          )
        })}
      </RecordList>

      <Dialog open={Boolean(selected)} onOpenChange={(open) => !open && setSelected(null)}>
        <DialogContent className="max-w-lg">
          {selected ? (
            <>
              <DialogHeader className="pr-10">
                <DialogTitle className="break-all">
                  {selected.title || selected.summary || "推送详情"}
                </DialogTitle>
                <DialogDescription>
                  {formatDate(selected.createdAt)} ·{" "}
                  {sourceOwnerText(selected.sourceType, selected.sourceOwner) ||
                    `${SOURCE_LABELS[selected.sourceType] ?? selected.sourceType} · ${selected.sourceLabel}`}
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-3 text-sm">
                {selected.title ? (
                  <p className="break-all text-muted-foreground">{selected.summary}</p>
                ) : null}
                <div className="space-y-1.5">
                  {selected.channels.map((c) => (
                    <div
                      key={c.channelId}
                      className="flex items-start justify-between gap-3 rounded-md border border-kumo-hairline px-2.5 py-2"
                    >
                      <div className="min-w-0">
                        <div className="font-medium">{c.channelName}</div>
                        <div className="break-all text-xs text-muted-foreground">
                          {c.message}
                        </div>
                      </div>
                      <span
                        className={`kumo-badge mt-0.5 shrink-0 ${
                          c.ok ? "kumo-badge-success" : "kumo-badge-neutral"
                        }`}
                      >
                        {c.ok ? "成功" : "失败"}
                      </span>
                    </div>
                  ))}
                </div>
                {selected.ip || selected.userAgent ? (
                  <div className="space-y-1 text-xs text-muted-foreground">
                    {selected.ip ? <p className="break-all">IP：{selected.ip}</p> : null}
                    {selected.userAgent ? (
                      <p className="break-all">UA：{selected.userAgent}</p>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </>
          ) : null}
        </DialogContent>
      </Dialog>

      <AlertDialog open={clearOpen} onOpenChange={setClearOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>清空推送历史</AlertDialogTitle>
            <AlertDialogDescription>
              清空全部推送历史？不受当前筛选影响，无法恢复
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction disabled={clearing} onClick={clearAll}>
              清空历史
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
