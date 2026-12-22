"use client"

import { useCallback, useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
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
import {
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from "@/components/ui/table"
import { TablePanel } from "@/components/shell/table-panel"
import { RowMeta } from "@/components/shell/row-meta"
import { RowTitle } from "@/components/shell/row-title"
import { PageHeader } from "@/components/shell/page-header"
import { EmptyScreen } from "@/components/shell/empty-screen"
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
      feedback.failed("清空失败", errorText(e, "请稍后重试"))
    } finally {
      setClearing(false)
    }
  }

  return (
    <div>
      <PageHeader
        title="推送历史"
        description="每次推送的审计记录"
        actions={
          <Button
            variant="destructive"
            size="sm"
            disabled={rows.length === 0}
            onClick={() => setClearOpen(true)}
          >
            清空历史
          </Button>
        }
      />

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

      <TablePanel minWidthClass="lg:min-w-[720px]" tableClassName="table-fixed">
        <TableHeader>
          <TableRow>
            <TableHead className="hidden lg:table-cell lg:w-[150px]">时间</TableHead>
            <TableHead className="hidden lg:table-cell lg:w-[170px]">来源</TableHead>
            <TableHead>标题 / 摘要</TableHead>
            <TableHead className="hidden lg:table-cell lg:w-[180px]">目标通道</TableHead>
            <TableHead className="hidden lg:table-cell lg:w-[80px]">结果</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow
              key={row.id}
              className="cursor-pointer"
              onClick={() => setSelected(row)}
            >
              <TableCell className="hidden whitespace-nowrap text-xs text-muted-foreground lg:table-cell">
                {formatDate(row.createdAt)}
              </TableCell>
              <TableCell className="hidden lg:table-cell">
                <div className="flex min-w-0 items-center gap-1.5">
                  <span className="kumo-badge kumo-badge-neutral">
                    {SOURCE_LABELS[row.sourceType] ?? row.sourceType}
                  </span>
                  <span className="truncate text-sm">
                    {sourceOwnerText(row.sourceType, row.sourceOwner) || row.sourceLabel}
                  </span>
                </div>
              </TableCell>
              <TableCell>
                <RowTitle
                  name={row.title || row.summary || "（无内容）"}
                  nameClassName="text-sm"
                  badge={
                    <span
                      className={`kumo-badge lg:hidden ${
                        row.ok ? "kumo-badge-success" : "kumo-badge-neutral"
                      }`}
                    >
                      {row.ok ? "成功" : "失败"}
                    </span>
                  }
                />
                <RowMeta>
                  <span>{formatDate(row.createdAt)}</span>
                  <span className="kumo-badge kumo-badge-neutral">
                    {SOURCE_LABELS[row.sourceType] ?? row.sourceType}
                  </span>
                  <span className="min-w-0 basis-full truncate">
                    {sourceOwnerText(row.sourceType, row.sourceOwner) || row.sourceLabel} ·{" "}
                    {row.channels.map((c) => c.channelName).join("、") || "—"}
                  </span>
                </RowMeta>
              </TableCell>
              <TableCell className="hidden lg:table-cell">
                <span className="block truncate text-xs text-muted-foreground">
                  {row.channels.map((c) => c.channelName).join("、") || "—"}
                </span>
              </TableCell>
              <TableCell className="hidden lg:table-cell">
                <span className={`kumo-badge ${row.ok ? "kumo-badge-success" : "kumo-badge-neutral"}`}>
                  {row.ok ? "成功" : "失败"}
                </span>
              </TableCell>
            </TableRow>
          ))}
          {!loading && rows.length === 0 ? (
            <TableRow>
              <TableCell colSpan={5}>
                <EmptyScreen headline="暂无推送历史" />
              </TableCell>
            </TableRow>
          ) : null}
        </TableBody>
      </TablePanel>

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
            <AlertDialogTitle>确认清空</AlertDialogTitle>
            <AlertDialogDescription>
              确定要清空全部推送历史吗？此操作无法撤销
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction disabled={clearing} onClick={clearAll}>
              清空
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
